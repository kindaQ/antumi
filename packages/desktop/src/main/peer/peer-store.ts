import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { base64Url, decodePairingCode, MOBILE_PROTOCOL_VERSION } from '@antumi/protocol'
import { generateKeyPair } from '@antumi/protocol/mobile'

// Another computer this app reaches through the bridge. The pairing code is used once to get the
// computer's pinned public key and the one-time handshake secret; after that only the private
// key of this computer and the pinned key are kept. No access code or new auth is involved here.

export const PeerConfig = z.object({
  name: z.string().min(1),
  computerName: z.string(),
  bridge: z.string().min(1),
  computerId: z.string().min(1),
  computerKey: z.string().min(1),
  pairingId: z.string().min(1),
  psk: z.string().min(1),
  // Set after the first successful pairing; later connections use the paired device instead.
  deviceId: z.string().optional(),
  privateKey: z.string().min(1)
})
export type PeerConfig = z.infer<typeof PeerConfig>

const Store = z.object({ peers: z.array(PeerConfig) })

function file(home: string): string {
  return path.join(home, 'peer', 'peers.json')
}

export async function readPeers(home: string): Promise<PeerConfig[]> {
  try {
    return Store.parse(JSON.parse(await readFile(file(home), 'utf8'))).peers
  } catch {
    return []
  }
}

export async function writePeers(home: string, peers: PeerConfig[]): Promise<void> {
  const target = file(home)
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
  await writeFile(target, JSON.stringify({ peers }), { mode: 0o600 })
}

function bridgeFromCode(text: string): { address: string; id: string } | null {
  const code = decodePairingCode(text)
  if (!code || code.v !== MOBILE_PROTOCOL_VERSION || code.bridges?.length !== 1) return null
  try {
    const url = new URL(code.bridges[0]!)
    const id = url.pathname.split('/').filter(Boolean).at(-1)
    if (!id || url.protocol !== 'ws:') return null
    return { address: url.host, id }
  } catch {
    return null
  }
}

// A pairing code shown by the other computer names it and how to reach it. The code is spent by
// the gateway as soon as the handshake succeeds, so the same code cannot pair a second computer.
export async function addPeerFromCode(home: string, codeText: string, name?: string): Promise<PeerConfig> {
  const code = decodePairingCode(codeText)
  const bridge = bridgeFromCode(codeText)
  if (!code || !bridge) throw new Error('This is not a pairing code for a computer reachable through the bridge')
  const peers = await readPeers(home)
  const label = (name ?? code.name ?? 'Other computer').trim().slice(0, 100)
  if (peers.some((peer) => peer.name === label)) throw new Error(`A computer named ${label} is already saved`)
  const peer: PeerConfig = {
    name: label,
    computerName: code.name,
    bridge: bridge.address,
    computerId: bridge.id,
    computerKey: code.key,
    pairingId: code.pairing,
    psk: code.psk,
    privateKey: base64Url.encode(generateKeyPair().privateKey)
  }
  await writePeers(home, [...peers, peer])
  return peer
}

export async function getPeer(home: string, name: string): Promise<PeerConfig | null> {
  return (await readPeers(home)).find((peer) => peer.name === name) ?? null
}

export async function savePeerDevice(home: string, name: string, deviceId: string): Promise<void> {
  const peers = await readPeers(home)
  const index = peers.findIndex((peer) => peer.name === name)
  if (index < 0) return
  peers[index] = { ...peers[index]!, deviceId }
  await writePeers(home, peers)
}

export async function removePeer(home: string, name: string): Promise<void> {
  await writePeers(home, (await readPeers(home)).filter((peer) => peer.name !== name))
}
