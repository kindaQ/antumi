import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import type { RpcClient } from '@antumi/protocol'
import { MAX_FILE_PREVIEW_BYTES } from '@antumi/protocol'
import type { BackendFilePut, BackendFileRead, BackendFiles, PutArea } from '../linux-backend/backend-elsewhere'

// The other computer's files, read and written through its core's RPC. There is no path from this
// machine to them, so this is the peer counterpart of ssh-files.ts (docs/REMOTE.md).

export function peerFiles(client: () => RpcClient | null, home: () => string | null, windows: () => boolean): BackendFiles {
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
      if (maxBytes > MAX_FILE_PREVIEW_BYTES) return { kind: 'too-large' }
      const read = await rpc.call('files.read', { ...scope(file), path: file })
      if (read.kind !== 'text') {
        if (read.reason === 'not-found') return { kind: 'missing' }
        if (read.reason === 'is-directory') return { kind: 'not-a-file' }
        if (read.reason === 'too-large') return { kind: 'too-large' }
        return { kind: 'unreachable', detail: read.reason }
      }
      return { kind: 'file', real: resolved.path, bytes: Buffer.from(read.text, 'utf8') }
    },

    async isDirectory(file): Promise<boolean | null> {
      const found = await kind(file)
      return found === null ? null : found === 'directory'
    },

    async put(local, area: PutArea): Promise<BackendFilePut> {
      const rpc = client()
      if (!rpc) return { kind: 'failed', detail: 'the other computer is not connected' }
      let size: number
      try {
        size = (await stat(local)).size
      } catch (error) {
        return { kind: 'failed', detail: error instanceof Error ? error.message : String(error) }
      }
      if (size > MAX_FILE_PREVIEW_BYTES) return { kind: 'too-large' }
      let text: string
      try {
        text = (await readFile(local)).toString('utf8')
      } catch (error) {
        return { kind: 'failed', detail: error instanceof Error ? error.message : String(error) }
      }
      const root = home()
      if (!root) return { kind: 'failed', detail: 'the other computer did not say where its home is' }
      const join = windows() ? path.win32.join : path.posix.join
      const target = join(root, '.antumi', area, `${Date.now()}-${randomUUID().slice(0, 8)}-${path.basename(local)}`)
      const result = await rpc.call('files.write', { roots: [target], path: target, text, expectedMtimeMs: null })
      return result.kind === 'saved' ? { kind: 'ok', path: target } : { kind: 'failed', detail: 'the file changed on the other computer' }
    },

    // Remote editors need a host to open a remote URL; that is phased with the browser proxy.
    editors: [],
    editorUrl: () => null
  }
}
