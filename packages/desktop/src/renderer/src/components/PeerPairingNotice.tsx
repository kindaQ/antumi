import { useEffect, useState } from 'react'
import { watchPeerPairingCode } from '../desktop-bridge'
import { t } from '../i18n'
import './peer-pairing-notice.css'

// The code shown at the other end of a peer handshake. The host's confirmation dialog shows the
// same code; unless they match, the user refuses there. It disappears once the host answers.
export function PeerPairingNotice() {
  const [code, setCode] = useState<string | null>(null)
  useEffect(() => watchPeerPairingCode(setCode), [])
  if (!code) return null
  return (
    <div className="peer-pairing-notice" role="alertdialog" aria-label={t('BackendLocation.peerConfirmCode')}>
      <p className="peer-pairing-notice-title">{t('BackendLocation.peerConfirmCode')}</p>
      <p className="peer-pairing-notice-code">{code.slice(0, 3)} {code.slice(3)}</p>
      <p className="peer-pairing-notice-hint">{t('BackendLocation.peerConfirmCodeHint')}</p>
    </div>
  )
}
