import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { Socket } from 'node:net'
import { WebSocket, WebSocketServer } from 'ws'
import {
  PROTOCOL_VERSION,
  rpcNotificationSchemas,
  type CoreEndpoint,
  type RpcClient,
  type RpcNotificationName
} from '@antumi/protocol'
import { MobileConnectError } from '@antumi/protocol/mobile'
import { startSocksEntry, type SocksEntry } from '../linux-backend/socks-entry'
import type { BackendElsewhere, BackendFiles } from '../linux-backend/backend-elsewhere'
import type { PeerBackendProblem, RemoteBackend } from '../../shared/backend-location'
import { connectPeer } from './connection'
import { publishPeerPairingCode } from './pairing-code'
import { peerFiles } from './peer-files'
import { getPeer, savePeerDevice, type PeerConfig } from './peer-store'

export type PeerSessionOptions = { name: string; home: string; version: string }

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
  private socks: Promise<SocksEntry> | null = null
  private readonly streams = new Map<string, Socket>()
  private stopped = false
  private config: PeerConfig | null = null

  // The proxy's data frames are for this main process, not the renderer's notification bus.
  private static readonly internalNotifications = new Set<RpcNotificationName>(['peerProxy.data', 'peerProxy.ended'])

  constructor(private readonly options: PeerSessionOptions) {
    this.filesValue = peerFiles(() => this.client)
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
      const connection = await connectPeer(config, publishPeerPairingCode)
      // The code belongs to the handshake only; it disappears as soon as the host answered.
      publishPeerPairingCode(null)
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
      publishPeerPairingCode(null)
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
        if (PeerSession.internalNotifications.has(name)) {
          this.onProxyNotification(name, params)
          return
        }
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

  // Bytes back from a stream the other computer dialled, and its end: hand them to the local
  // browser socket that opened it. Unknown streams are from before a restart and are ignored.
  private onProxyNotification(name: RpcNotificationName, params: unknown): void {
    if (name === 'peerProxy.data') {
      const { stream, data } = params as { stream: string; data: string }
      const socket = this.streams.get(stream)
      if (socket && !socket.destroyed) socket.write(Buffer.from(data, 'base64'))
    } else if (name === 'peerProxy.ended') {
      const { stream } = params as { stream: string }
      const socket = this.streams.get(stream)
      if (socket && !socket.destroyed) socket.end()
      this.streams.delete(stream)
    }
  }

  async endpoint(): Promise<CoreEndpoint | null> {
    return this.stopped ? null : this.endpointValue
  }

  replaceOldDaemon(): Promise<void> {
    // Nothing is installed or replaced on the other computer.
    return Promise.resolve()
  }

  setBrowserHost(_host: { port: number; token: string } | null): void {
    // The browser host runs here; core on the other computer finds it through its own endpoint file.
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

  // A local SOCKS5 entry for the built-in browser. Each connection gets a stream id, opened on the
  // other computer; its bytes cross the encrypted link as peerProxy calls and data notifications, so
  // the bridge sees only ciphertext and `localhost` resolves on that computer, not here.
  socksPort(): Promise<number | null> {
    if (this.stopped) return Promise.resolve(null)
    this.socks ??= startSocksEntry((host, port, socket) => {
      const client = this.client
      if (!client || this.stopped) {
        socket.destroy()
        return
      }
      const stream = randomBytes(12).toString('base64url')
      this.streams.set(stream, socket)
      void client.call('peerProxy.open', { stream, host, port }).catch(() => {
        this.streams.delete(stream)
        socket.destroy()
      })
      socket.on('data', (chunk) => {
        if (client && !socket.destroyed) void client.call('peerProxy.data', { stream, data: chunk.toString('base64') }).catch(() => socket.destroy())
      })
      const close = () => {
        if (!this.streams.delete(stream)) return
        if (client && !this.stopped) void client.call('peerProxy.end', { stream }).catch(() => {})
      }
      socket.on('close', close)
      socket.on('error', close)
    })
    return this.socks.then((entry) => entry.port)
  }

  coreVersion(): string | null {
    return this.welcome?.serverVersion ?? null
  }

  stop(): void {
    this.stopped = true
    publishPeerPairingCode(null)
    for (const socket of this.sockets) socket.close()
    this.sockets.clear()
    this.server?.close()
    this.server = null
    for (const socket of this.streams.values()) socket.destroy()
    this.streams.clear()
    void this.socks?.then((entry) => entry.close())
    this.socks = null
    this.connection?.close()
    this.connection = null
    this.client = null
    this.endpointValue = null
  }
}
