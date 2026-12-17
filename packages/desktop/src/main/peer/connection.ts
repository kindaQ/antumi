import os from 'node:os'
import { WebSocket } from 'ws'
import { base64Url } from '@antumi/protocol'
import { connectMobile, keyPairFromPrivate, type MobileConnection } from '@antumi/protocol/mobile'
import type { PeerConfig } from './peer-store'

// The desktop's side of the peer link. It reuses the phone connector unchanged: same Noise
// handshake, same encrypted link, same JSON-RPC. What differs is where it dials (a peer path on
// the bridge) and that the gateway declares it a peer, so core gives it full desktop access.

export type PeerConnection = MobileConnection

export async function connectPeer(config: PeerConfig, onPairingCode?: (code: string) => void): Promise<PeerConnection> {
  const paired = Boolean(config.deviceId)
  const addresses = config.bridges?.length ? config.bridges : [config.bridge]
  return connectMobile({
    urls: addresses.map((address) => `ws://${address}/v1/peer/${config.computerId}`),
    mode: paired ? 'connect' : 'pair',
    staticKey: keyPairFromPrivate(base64Url.decode(config.privateKey)),
    computerKey: base64Url.decode(config.computerKey),
    ...(paired ? {} : { pairing: { id: config.pairingId, psk: base64Url.decode(config.psk) } }),
    hello: { name: config.computerName || os.hostname(), platform: 'other', app: 'antumi-desktop' },
    ...(onPairingCode ? { onPairingCode } : {}),
    WebSocketImpl: WebSocket as unknown as typeof globalThis.WebSocket,
    connectTimeoutMs: 15_000,
    confirmTimeoutMs: 180_000
  })
}
