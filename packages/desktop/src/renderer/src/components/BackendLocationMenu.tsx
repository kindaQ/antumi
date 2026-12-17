import { useEffect, useRef, useState } from 'react'
import type { BackendLocation, PeerAddReason } from '../../../shared/backend-location'
import { serverLabel } from '../backend-location-labels'
import { readBackendLocation, sameLocation, useBackendLocation } from '../backend-location-state'
import { addPeer, setBackendLocation } from '../desktop-bridge'
import { setSettingsOpen, useCore } from '../core-store'
import { t } from '../i18n'
import { PickerItem, type PickerOption } from './ChatPicker'
import { ContextMenu, type MenuPoint } from './ContextMenu'
import { backendLocationOptions, confirmSwitch, locationOfOption, peerAddErrorText, PEER_OPTION } from './BackendLocationSettings'
import { ChevronDownIcon, CloudIcon, LaptopIcon, PlusIcon } from './icons'
import './backend-location-menu.css'

// The runtime location at the top of the main menu: the places the user already kept, one click
// away, instead of a trip through Settings every time. It is also where the first other computer
// is added — a peer needs neither WSL nor SSH here, so the menu must never hide for lack of one.
export function BackendLocationMenu({ compact = false }: { compact?: boolean }) {
  const state = useBackendLocation((s) => s.state)
  const [at, setAt] = useState<MenuPoint | null>(null)
  const [menuWidth, setMenuWidth] = useState<number | null>(null)
  const [askingPeer, setAskingPeer] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  if (!state) return null

  const options = backendLocationOptions(state, {
    addPeer: () => { setAt(null); setAskingPeer(true) }
  })
  const choices: { option: PickerOption; location?: BackendLocation; onSelect: () => void }[] = options.flatMap((option) => {
    if (option.value === PEER_OPTION) return [{ option, onSelect: () => { setAt(null); setAskingPeer(true) } }]
    const location = locationOfOption(state, option.value)
    return location ? [{ option, location, onSelect: () => void choose(location) }] : []
  })
  const label = state.chosen.kind === 'ssh'
    ? serverLabel(state, state.chosen.host)
    : state.chosen.kind === 'peer' ? t('BackendLocation.peer', { name: state.chosen.name })
      : state.chosen.kind === 'local' ? t('BackendLocation.local') : t('BackendLocation.wsl', { distro: state.chosen.distro })
  const open = () => {
    const box = button.current?.getBoundingClientRect()
    if (!box) return
    // As wide as the bar that opened it, so the two read as one column rather than a narrow card.
    setMenuWidth(compact ? null : box.width)
    setAt({ x: box.left, y: box.bottom + 4 })
  }
  const choose = async (location: BackendLocation) => {
    setAt(null)
    if (!await confirmSwitch(location, state)) return
    // Main restarts the app once it has saved the choice; only a refusal comes back.
    if (!await setBackendLocation(location)) useCore.setState({ error: t('BackendLocation.switchFailed') })
  }
  return (
    <>
      <button
        ref={button}
        type="button"
        className="inbox-entry backend-location-menu"
        data-compact={compact || undefined}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        aria-label={`${t('BackendLocation.choose')}：${label}`}
        title={`${t('BackendLocation.choose')}：${label}`}
        onClick={() => (at ? setAt(null) : open())}
      >
        {state.chosen.kind === 'local' ? <LaptopIcon /> : <CloudIcon />}
        {!compact && (
          <>
            <span className="backend-location-menu-label">{label}</span>
            <ChevronDownIcon />
          </>
        )}
      </button>
      {!compact && <div className="backend-location-menu-divider" role="separator" />}
      {at && (
        <ContextMenu at={at} align="start" above={false} trigger={button.current} width={menuWidth ?? undefined} label={t('BackendLocation.choose')} onClose={() => setAt(null)}>
          <div className="backend-location-menu-head-title">{t('BackendLocation.choose')}</div>
          {choices.map(({ option, location, onSelect }) => {
            const current = location !== undefined && sameLocation(location, state.chosen)
            return (
              <PickerItem
                key={option.value}
                option={{ ...option, disabled: option.disabled || current }}
                checked={current}
                onSelect={onSelect}
              />
            )
          })}
          <div className="menu-separator" role="separator" />
          <button type="button" role="menuitem" className="menu-item" onClick={() => { setAt(null); setSettingsOpen(true, 'backend-location') }}>
            <span className="chat-picker-item-text">
              <span className="chat-picker-item-label">{t('BackendLocation.manageServers')}</span>
            </span>
          </button>
        </ContextMenu>
      )}
      {askingPeer && <PeerAddDialog onClose={() => setAskingPeer(false)} onAdded={() => { setAskingPeer(false); void readBackendLocation() }} />}
    </>
  )
}

// Pairing another computer, in the same place the locations are chosen: the code the other
// machine shows is pasted here and the new peer joins the list without a trip to Settings.
function PeerAddDialog({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [code, setCode] = useState('')
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<PeerAddReason | null>(null)
  useEffect(() => {
    dialog.current?.showModal()
    return () => dialog.current?.close()
  }, [])
  const submit = async () => {
    setAdding(true)
    setError(null)
    const added = await addPeer(code.trim())
    setAdding(false)
    if (!added.peers) {
      setError(added.error ?? 'invalid-code')
      return
    }
    onAdded()
  }
  return (
    <dialog ref={dialog} className="modal backend-location-peer-dialog" aria-labelledby="backend-location-peer-title" onCancel={(event) => { event.preventDefault(); if (!adding) onClose() }}>
      <form className="backend-location-peer-body" onSubmit={(event) => { event.preventDefault(); void submit() }}>
        <h2 id="backend-location-peer-title"><PlusIcon />{t('BackendLocation.peerOption')}</h2>
        <p>{t('BackendLocation.peerCodeHint')}</p>
        <textarea
          className="input backend-location-peer-code"
          aria-label={t('BackendLocation.peerCode')}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          rows={4}
          placeholder={t('BackendLocation.peerCode')}
          value={code}
          disabled={adding}
          autoFocus
          onChange={(event) => setCode(event.target.value)}
        />
        {error !== null && <p className="backend-location-peer-error" role="status">{peerAddErrorText(error)}</p>}
        <footer className="backend-location-peer-actions">
          <button type="button" className="button ghost" disabled={adding} onClick={onClose}>{t('BackendLocation.cancel')}</button>
          <button type="submit" className="button primary" disabled={adding || !code.trim()}>{t('BackendLocation.peerAdd')}</button>
        </footer>
      </form>
    </dialog>
  )
}
