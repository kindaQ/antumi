// The confirmation code shown on the computer being paired, so the user at the other end can
// compare it with the code the host's confirmation dialog shows. Main keeps the latest value as
// well as pushing it: a window that loads after the handshake began can still ask for it.

let current: string | null = null
let publish: ((code: string | null) => void) | null = null

export function peerPairingCode(): string | null {
  return current
}

export function publishPeerPairingCode(code: string | null): void {
  current = code
  publish?.(code)
}

export function onPeerPairingCode(listener: (code: string | null) => void): void {
  publish = listener
  listener(current)
}
