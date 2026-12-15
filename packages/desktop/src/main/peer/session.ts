import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { WebSocket, WebSocketServer } from 'ws'
import {
  PROTOCOL_VERSION,
  rpcNotificationSchemas,
  type CoreEndpoint,
  type RpcClient,
  type RpcNotificationName
} from '@antumi/protocol'
import { MobileConnectError } from '@antumi/protocol/mobile'
import type { BackendElsewhere, BackendFiles } from '../linux-backend/backend-elsewhere'
import type { PeerBackendProblem, RemoteBackend } from '../../shared/backend-location'
import { connectPeer } from './connection'
import { peerFiles } from './peer-files'
import { getPeer, savePeerDevice, type PeerConfig } from './peer-store'

export type PeerSessionOptions = { name: string; home: string; version: string; log?: (line: string) => void }

// A backend on another computer, reached through the bridge. Main owns a local JSON-RPC endpoint
// that behaves like a core endpoint to the renderer; every frame is carried over the peer link to
// that computer's core. The session is a BackendElsewhere like SSH and WSL, so the rest of the app
// asks only what it can do, never which kind it is.
export class PeerSession implements BackendElsewhere {
  private connection: import('@antumi/protocol/mobile').MobileConnection | null = null
  private client: RpcClient | null = null
  private welcome: import('@antumi/protocol/mobile').MobileWelcome | null = null
  private server: WebSocketServer | null = null
  private endpointValue: CoreEndpoint | null = null
  private readonly sockets = new Set<WebSocket>()
  private readonly filesValue: BackendFiles
  private stopped = false
  private config: PeerConfig | null = null

  constructor(private readonly options: PeerSessionOptions) {
    this.filesValue = peerFiles(
      () => this.client,
      () => this.welcome?.home?.path ?? null,
      () => this.welcome?.home?.windows ?? false
    )
  }

  get where(): RemoteBackend {
    return { kind: 'peer', name: this.options.name }
  }

  async start(): Promise<PeerBackendProblem | null> {
    if (this.stopped) return null
    const config = await getPeer(this.options.home, this.options.name)
    if (!config) return { kind: 'peer-not-paired', name: this.options.name }
    this.config = config
    try {
      const connection = await connectPeer(config, (code) => this.options.log?.(`peer pairing code: ${code}`))
      if (this.stopped) {
        connection.close()
        return null
      }
      this.connection = connection
      this.client = connection
      this.welcome = connection.welcome
      if (!config.deviceId) await savePeerDevice(this.options.home, config.name, connection.welcome.deviceId)
      await this.listen()
      return null
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      const reason = error instanceof MobileConnectError ? error.reason : null
      if (reason === 'rejected') return { kind: 'peer-rejected', name: this.options.name, detail }
      if (reason === 'protocol' || reason === 'wrong-computer') return { kind: 'peer-protocol', name: this.options.name, detail }
      return { kind: 'peer-unreachable', name: this.options.name, detail }
    }
  }

  private async listen(): Promise<void> {
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    this.server = server
    await once(server, 'listening')
    const port = (server.address() as AddressInfo).port
    const token = randomBytes(24).toString('base64url')
    this.endpointValue = { port, token, pid: process.pid, protocolVersion: PROTOCOL_VERSION, version: this.options.version }

    for (const name of Object.keys(rpcNotificationSchemas) as RpcNotificationName[]) {
      this.client?.on(name, (params) => {
        const frame = JSON.stringify({ jsonrpc: '2.0', method: name, params })
        for (const socket of this.sockets) if (socket.readyState === WebSocket.OPEN) socket.send(frame)
      })
    }

    server.on('connection', (socket, request) => {
      const url = new URL(request.url ?? '/', 'http://localhost')
      if (url.searchParams.get('token') !== token) {
        socket.close()
        return
      }
      this.sockets.add(socket)
      socket.on('close', () => this.sockets.delete(socket))
      socket.on('error', () => this.sockets.delete(socket))
      socket.on('message', (data) => this.forward(socket, data.toString()))
    })
  }

  private forward(socket: WebSocket, text: string): void {
    let frame: { id?: number; method?: string; params?: unknown }
    try {
      frame = JSON.parse(text)
    } catch {
      return
    }
    if (typeof frame?.method !== 'string') return
    const call = this.client?.call as ((method: string, params: unknown) => Promise<unknown>) | undefined
    if (!call) return
    const done = (reply: unknown) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(reply))
    }
    void call(frame.method, frame.params ?? {}).then(
      (result) => {
        if (typeof frame.id === 'number') done({ jsonrpc: '2.0', id: frame.id, result })
      },
      (error: { code?: number; message?: string; reason?: string | null }) => {
        if (typeof frame.id !== 'number') return
        done({
          jsonrpc: '2.0',
          id: frame.id,
          error: {
            code: error.code ?? -32000,
            message: error.message ?? 'the other computer could not answer',
            ...(error.reason ? { data: { reason: error.reason } } : {})
          }
        })
      }
    )
  }

  async endpoint(): Promise<CoreEndpoint | null> {
    return this.stopped ? null : this.endpointValue
  }

  replaceOldDaemon(): Promise<void> {
    // Nothing is installed or replaced on the other computer.
    return Promise.resolve()
  }

  setBrowserHost(_host: { port: number; token: string } | null): void {
    // The browser proxy is a later phase; until then pages come from this machine.
  }

  toBackendPath(_local: string): null {
    return null
  }

  fromBackendPath(_path: string): null {
    return null
  }

  dialogStart(): undefined {
    return undefined
  }

  files(): BackendFiles {
    return this.filesValue
  }

  socksPort(): Promise<number | null> {
    return Promise.resolve(null)
  }

  coreVersion(): string | null {
    return this.welcome?.serverVersion ?? null
  }

  stop(): void {
    this.stopped = true
    for (const socket of this.sockets) socket.close()
    this.sockets.clear()
    this.server?.close()
    this.server = null
    this.connection?.close()
    this.connection = null
    this.client = null
    this.endpointValue = null
  }
}
