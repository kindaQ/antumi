import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodePairingCode, MOBILE_PROTOCOL_VERSION } from '@antumi/protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addPeerFromCode, PeerAddError, readPeers } from './peer-store'

const ID = 'A'.repeat(22)
const bridge = (host: string) => `ws://${host}:7830/v1/phone/${ID}`
const code = (bridges: string[]) => encodePairingCode({
  v: MOBILE_PROTOCOL_VERSION,
  name: '另一台电脑',
  key: 'k'.repeat(43),
  pairing: 'pairing-1',
  psk: 'secret',
  port: 7820,
  hosts: [],
  ...(bridges.length ? { bridges } : {})
})
const reason = async (text: string): Promise<string | null> => {
  try {
    await addPeerFromCode(home, text)
    return null
  } catch (error) {
    return error instanceof PeerAddError ? error.reason : 'unexpected'
  }
}

let home: string
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'antumi-peers-')) })
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

describe('adding a computer from a pairing code', () => {
  it('keeps the home bridge and the id from the code', async () => {
    const peer = await addPeerFromCode(home, code([bridge('8.8.8.8')]))
    expect(peer).toMatchObject({ bridge: '8.8.8.8:7830', bridges: ['8.8.8.8:7830'], computerId: ID, computerKey: 'k'.repeat(43) })
    expect(peer.privateKey).toBeTruthy()
    expect(await readPeers(home)).toHaveLength(1)
  })

  it('keeps every bridge the code lists, so a computer with nodes can still be paired', async () => {
    const peer = await addPeerFromCode(home, code([bridge('node-a'), bridge('node-b'), bridge('home')]))
    expect(peer.bridges).toEqual(['node-a:7830', 'node-b:7830', 'home:7830'])
    // The home bridge is last in bridgesForPhones; it stays the one shown in settings.
    expect(peer.bridge).toBe('home:7830')
  })

  it('says what to do for each way a code can be refused', async () => {
    expect(await reason('not a code')).toBe('invalid-code')
    expect(await reason(code([]))).toBe('no-bridge')
    expect(await reason(code([bridge('home')]))).toBeNull()
    expect(await reason(code([bridge('home')]))).toBe('duplicate')
  })
})
