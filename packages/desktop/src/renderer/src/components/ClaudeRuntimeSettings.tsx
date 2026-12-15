import { useEffect, useId, useRef, useState } from 'react'
import { CLAUDE_AUTO_COMPACT_MAX, CLAUDE_AUTO_COMPACT_MIN } from '@antumi/protocol'
import { setChatSettings, useCore } from '../core-store'
import { t } from '../i18n'
import { useOccludesBrowser } from '../browser-occlusion'
import { CloseIcon } from './icons'
import { SettingsRow, Toggle } from './SettingsControls'

function WindowInput({ tokens }: { tokens: number | null }) {
  const id = useId()
  const saved = tokens === null ? '' : String(tokens)
  const [draft, setDraft] = useState(saved)
  const [saving, setSaving] = useState(false)
  return (
    <form className="agent-install-actions" onSubmit={async (event) => {
      event.preventDefault()
      if (saving || draft === saved) return
      setSaving(true)
      try {
        await setChatSettings({ claudeAutoCompactWindow: draft === '' ? null : Number(draft) })
      } finally {
        setSaving(false)
      }
    }}>
      <label className="settings-number">
        <span>{t('ClaudeAutoCompactSettings.window')}</span>
        <input className="input" type="number" min={CLAUDE_AUTO_COMPACT_MIN} max={CLAUDE_AUTO_COMPACT_MAX}
          step={1} placeholder="200000" aria-describedby={id} disabled={saving} value={draft}
          onChange={(event) => setDraft(event.target.value)} />
        <span>tokens</span>
      </label>
      <button type="submit" className="button" disabled={saving || draft === saved}>{t('ChatCommandSettings.save', { value1: '' })}</button>
      <p className="settings-row-description" id={id}>{t('ClaudeAutoCompactSettings.description')}</p>
    </form>
  )
}

export function ClaudeRuntimeSettings() {
  const tokens = useCore((state) => state.chatSettings?.claudeAutoCompactWindow)
  const userBrowser = useCore((state) => state.chatSettings?.userBrowser)
  const [open, setOpen] = useState(false)
  if (tokens === undefined && userBrowser === undefined) return null
  return <>
    <button type="button" className="button small" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {t('ClaudeAutoCompactSettings.runtime')}
    </button>
    {open && <RuntimeDialog tokens={tokens} userBrowser={userBrowser} onClose={() => setOpen(false)} />}
  </>
}

function RuntimeDialog({ tokens, userBrowser, onClose }: {
  tokens: number | null | undefined
  userBrowser: boolean | undefined
  onClose: () => void
}) {
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return (
    <dialog ref={dialog} className="modal" aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="modal-body">
        <header className="modal-header">
          <h2 id={titleId}>{t('ClaudeAutoCompactSettings.runtimeTitle')}</h2>
          <button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} onClick={onClose}><CloseIcon /></button>
        </header>
        {tokens !== undefined && <WindowInput key={tokens} tokens={tokens} />}
        {userBrowser !== undefined && (
          <SettingsRow
            label={t('SettingsPage.letClaudeCodeUseYourChrome')}
            description={t('SettingsPage.useTheClaudeInChromeExtensionToOpen')}
            control={(labelId) => (
              <Toggle labelId={labelId} checked={userBrowser} onChange={(next) => void setChatSettings({ userBrowser: next })} />
            )}
          />
        )}
      </div>
    </dialog>
  )
}
