import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstat, readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import type { RpcClient } from '@antumi/protocol'
import { MAX_FILE_PREVIEW_BYTES } from '@antumi/protocol'
import { envValue } from '@antumi/protocol/node'
import type { BackendFilePut, BackendFileRead, BackendFiles, PutArea } from '../linux-backend/backend-elsewhere'

// The other computer's files, read and written through its peer host's RPC (docs/REMOTE.md). There
// is no path from this machine to them, and core's files.read is text-only, so bytes go base64 over
// the encrypted link. This is the peer counterpart of ssh-files.ts.

const MAX_DROP_BYTES = 100 * 1024 * 1024

function tarExecutable(): string {
  return process.platform === 'win32'
    ? path.join(envValue(process.env, 'SystemRoot', 'win32') ?? 'C:\\Windows', 'System32', 'tar.exe')
    : '/usr/bin/tar'
}

// A folder dropped here is sent as a tar so its tree arrives intact; the peer host untars it.
function tarOf(folder: string, limit: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const child = spawn(tarExecutable(), ['-cf', '-', '-C', path.dirname(folder), path.basename(folder)], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let said = ''
    child.stderr.on('data', (chunk: Buffer) => { said += chunk.toString() })
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) child.kill()
      else chunks.push(chunk)
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (size > limit) resolve(null)
      else if (code === 0) resolve(Buffer.concat(chunks))
      else reject(new Error(said.trim() || `tar exited ${String(code)}`))
    })
  })
}

async function folderSize(folder: string, limit: number): Promise<number> {
  let total = 0
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (total > limit) return
      const at = path.join(dir, entry.name)
      if (entry.isDirectory()) await walk(at)
      else if (entry.isFile()) total += (await lstat(at)).size
    }
  }
  await walk(folder)
  return total
}

export function peerFiles(client: () => RpcClient | null): BackendFiles {
  const scope = (file: string) => ({ roots: [file] })

  async function kind(file: string): Promise<'file' | 'directory' | null> {
    const rpc = client()
    if (!rpc) return null
    const resolved = await rpc.call('files.resolve', { ...scope(file), path: file })
    return resolved?.kind ?? null
  }

  return {
    async read(file, maxBytes): Promise<BackendFileRead> {
      const rpc = client()
      if (!rpc) return { kind: 'unreachable', detail: 'the other computer is not connected' }
      const resolved = await rpc.call('files.resolve', { ...scope(file), path: file })
      if (!resolved) return { kind: 'missing' }
      if (resolved.kind === 'directory') return { kind: 'not-a-file' }
      if (maxBytes > MAX_FILE_PREVIEW_BYTES * 4) return { kind: 'too-large' }
      // peerFile.read returns bytes even for a file the text-only files.read calls binary.
      const result = await rpc.call('peerFile.read', { path: resolved.path, maxBytes })
      if (result.kind === 'file') return { kind: 'file', real: result.path, bytes: Buffer.from(result.data, 'base64') }
      if (result.kind === 'missing') return { kind: 'missing' }
      if (result.kind === 'not-a-file') return { kind: 'not-a-file' }
      if (result.kind === 'too-large') return { kind: 'too-large' }
      return { kind: 'unreachable', detail: result.detail }
    },

    async isDirectory(file): Promise<boolean | null> {
      const found = await kind(file)
      return found === null ? null : found === 'directory'
    },

    async put(local, area: PutArea): Promise<BackendFilePut> {
      const rpc = client()
      if (!rpc) return { kind: 'failed', detail: 'the other computer is not connected' }
      let info
      try {
        info = await stat(local)
      } catch (error) {
        return { kind: 'failed', detail: error instanceof Error ? error.message : String(error) }
      }
      const name = path.basename(local)
      try {
        if (info.isFile()) {
          if (info.size > MAX_DROP_BYTES) return { kind: 'too-large' }
          const data = (await readFile(local)).toString('base64')
          return await rpc.call('peerFile.put', { area, name, data, directory: false })
        }
        if (!info.isDirectory()) return { kind: 'failed', detail: 'not a file or folder' }
        if (await folderSize(local, MAX_DROP_BYTES) > MAX_DROP_BYTES) return { kind: 'too-large' }
        const archive = await tarOf(local, MAX_DROP_BYTES * 2)
        if (!archive) return { kind: 'too-large' }
        return await rpc.call('peerFile.put', { area, name, data: archive.toString('base64'), directory: true })
      } catch (error) {
        return { kind: 'failed', detail: error instanceof Error ? error.message : String(error) }
      }
    },

    // Remote editors need a host to open a remote URL; a peer has no path the other machine opens.
    editors: [],
    editorUrl: () => null
  }
}
