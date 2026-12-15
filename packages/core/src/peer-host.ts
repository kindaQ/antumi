import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { envValue } from '@antumi/protocol/node'
import type { Connection } from './rpc-server'

// The side of a peer link that runs beside core (docs/REMOTE.md). A peer computer has no path to
// these files and no network here of its own, so it asks this host to read bytes and open streams;
// everything is carried over the encrypted link to core. Only a peer can reach these methods: they
// are deliberately absent from MOBILE_METHODS. Each connection has its own set of streams, and they
// are cut when that connection closes.

export type PeerFileRead =
  | { kind: 'file'; path: string; data: string }
  | { kind: 'missing' }
  | { kind: 'not-a-file' }
  | { kind: 'too-large' }
  | { kind: 'unreachable'; detail: string }

export type PeerFilePut =
  | { kind: 'ok'; path: string }
  | { kind: 'too-large' }
  | { kind: 'failed'; detail: string }

const MAX_PUT_BYTES = 100 * 1024 * 1024
const CONNECT_TIMEOUT_MS = 20_000

type Streams = Map<string, net.Socket>

export class PeerHost {
  // Each connection keeps its own stream table: ids from two computers cannot collide, and closing
  // a connection takes exactly the streams it opened with it.
  private readonly byConnection = new WeakMap<Connection, Streams>()

  constructor(private readonly home: () => string) {}

  private streams(connection: Connection): Streams {
    let held = this.byConnection.get(connection)
    if (!held) {
      held = new Map()
      this.byConnection.set(connection, held)
      connection.onClose(() => this.closeAll(held!))
    }
    return held
  }

  private closeAll(held: Streams): void {
    for (const socket of held.values()) socket.destroy()
    held.clear()
  }

  async read(file: string, maxBytes: number): Promise<PeerFileRead> {
    if (!path.isAbsolute(file) || file.includes('\0')) return { kind: 'missing' }
    try {
      const info = await stat(file)
      if (info.isDirectory()) return { kind: 'not-a-file' }
      if (!info.isFile()) return { kind: 'unreachable', detail: 'not a regular file' }
      if (info.size > maxBytes) return { kind: 'too-large' }
      const bytes = await readFile(file)
      if (bytes.length > maxBytes) return { kind: 'too-large' }
      return { kind: 'file', path: await realpath(file).catch(() => file), data: bytes.toString('base64') }
    } catch (error) {
      if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return { kind: 'missing' }
      return { kind: 'unreachable', detail: error instanceof Error ? error.message : String(error) }
    }
  }

  // Puts a file or an untarred folder under ~/.antumi/<area>/<id>/ so the agent there can read it.
  async put(area: 'drops' | 'downloads', name: string, data: string, directory: boolean | undefined): Promise<PeerFilePut> {
    const bytes = Buffer.from(data, 'base64')
    if (bytes.length > MAX_PUT_BYTES) return { kind: 'too-large' }
    const safe = path.basename(name)
    if (!safe || safe === '.' || safe === '..') return { kind: 'failed', detail: 'bad name' }
    const folder = path.join(this.home(), '.antumi', area, randomUUID())
    try {
      await mkdir(folder, { recursive: true, mode: 0o700 })
      if (!directory) {
        const target = path.join(folder, safe)
        await writeFile(target, bytes, { mode: 0o600 })
        return { kind: 'ok', path: target }
      }
      const code = await untar(bytes, folder)
      if (code !== 0) return { kind: 'failed', detail: `could not unpack folder (exit ${String(code)})` }
      // A tar of a single folder leaves that folder directly under our own; name it as dropped.
      return { kind: 'ok', path: folder }
    } catch (error) {
      return { kind: 'failed', detail: error instanceof Error ? error.message : String(error) }
    }
  }

  open(connection: Connection, stream: string, host: string, port: number): void {
    const held = this.streams(connection)
    held.get(stream)?.destroy()
    const socket = net.createConnection({ host, port })
    held.set(stream, socket)
    socket.setTimeout(CONNECT_TIMEOUT_MS, () => socket.destroy())
    socket.on('connect', () => socket.setTimeout(0))
    socket.on('data', (chunk) => connection.notify('peerProxy.data', { stream, data: chunk.toString('base64') }))
    socket.on('close', () => {
      held.delete(stream)
      connection.notify('peerProxy.ended', { stream })
    })
    socket.on('error', () => socket.destroy())
  }

  send(connection: Connection, stream: string, data: string): void {
    const socket = this.streams(connection).get(stream)
    if (socket && !socket.destroyed) socket.write(Buffer.from(data, 'base64'))
  }

  end(connection: Connection, stream: string): void {
    const socket = this.streams(connection).get(stream)
    if (socket && !socket.destroyed) socket.end()
  }
}

// The system tar, as ssh-files.ts uses: bsdtar on macOS, tar.exe on Windows, /usr/bin/tar elsewhere.
function tarExecutable(): string {
  if (process.platform === 'win32') return path.join(envValue(process.env, 'SystemRoot', 'win32') ?? 'C:\\Windows', 'System32', 'tar.exe')
  return '/usr/bin/tar'
}

function untar(bytes: Buffer, folder: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(tarExecutable(), ['-xf', '-', '-C', folder], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })
    child.on('error', reject)
    child.on('close', (code) => resolve(code ?? 1))
    child.stdin.on('error', () => {})
    child.stdin.end(bytes)
  })
}
