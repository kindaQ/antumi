import { createServer } from 'node:net'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { fakeConnection, tick, until } from './fake-connection'
import { PeerHost } from './peer-host'

describe('the peer host', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })
  const home = () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'peer-host-'))
    dirs.push(dir)
    return dir
  }

  it('reads text and binary files as base64, and says when one is missing or too large', async () => {
    const dir = home()
    writeFileSync(path.join(dir, 'note.txt'), 'hello')
    writeFileSync(path.join(dir, 'image.bin'), Buffer.from([0, 1, 2, 255]))
    const host = new PeerHost(() => dir)

    expect(await host.read(path.join(dir, 'note.txt'), 100)).toEqual({
      kind: 'file', path: path.join(dir, 'note.txt'), data: Buffer.from('hello').toString('base64')
    })
    const binary = await host.read(path.join(dir, 'image.bin'), 100)
    expect(binary.kind).toBe('file')
    if (binary.kind === 'file') expect(Buffer.from(binary.data, 'base64')).toEqual(Buffer.from([0, 1, 2, 255]))
    expect(await host.read(path.join(dir, 'none'), 100)).toEqual({ kind: 'missing' })
    expect(await host.read(dir, 100)).toEqual({ kind: 'not-a-file' })
    expect(await host.read(path.join(dir, 'note.txt'), 2)).toEqual({ kind: 'too-large' })
  })

  it('puts a dropped file under the peer home and answers with its path', async () => {
    const dir = home()
    const host = new PeerHost(() => dir)
    const result = await host.put('drops', 'notes.txt', Buffer.from('a drop').toString('base64'), false)
    expect(result.kind).toBe('ok')
    if (result.kind === 'ok') {
      expect(result.path).toContain(path.join('.antumi', 'drops'))
      expect(result.path.endsWith('notes.txt')).toBe(true)
      expect(await readFile(result.path, 'utf8')).toBe('a drop')
    }
  })

  it('dials a stream, returns the bytes it hears to that connection, and forwards bytes and end', async () => {
    const server = createServer((socket) => {
      socket.on('data', (chunk: Buffer) => socket.write(Buffer.from(chunk).reverse()))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('no echo port')

    const host = new PeerHost(() => home())
    const connection = fakeConnection()
    host.open(connection, 's1', '127.0.0.1', address.port)
    host.send(connection, 's1', Buffer.from('abc').toString('base64'))
    const echoed = await until(() => {
      const data = connection.last('peerProxy.data')
      return data?.stream === 's1' ? Buffer.from(data.data, 'base64').toString('utf8') : undefined
    })
    expect(echoed).toBe('cba')
    host.end(connection, 's1')
    await until(() => connection.last('peerProxy.ended')?.stream === 's1' || undefined)
    connection.close()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await tick()
  })

  it('cuts every stream a connection opened when that connection closes', async () => {
    const server = createServer((socket) => socket.resume())
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('no port')
    const host = new PeerHost(() => home())
    const connection = fakeConnection()
    host.open(connection, 's2', '127.0.0.1', address.port)
    connection.close()
    await until(() => connection.last('peerProxy.ended')?.stream === 's2' || undefined)
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
})
