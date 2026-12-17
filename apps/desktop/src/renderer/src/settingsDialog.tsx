import { lazy, Suspense, type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef } from 'react'
import type { AppState } from '@oyakata/core'
import { t } from './i18n'

// Keep focus and Escape inside the dialog even while the settings load for the first time.
const SettingsBody = lazy(() => import('./settings'))

type Update = (fn: (s: AppState) => AppState) => void

export function SettingsDialog(props: { state: AppState; update: Update; onClose: () => void }) {
  const dialog = useRef<HTMLElement>(null)
  useEffect(() => {
    // Taken first and kept from going further: Esc closes the settings and must not reach a
    // terminal or a chat behind them, where it would stop the agent.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      if (dialog.current?.querySelector('dialog[open]')) return
      e.preventDefault()
      e.stopPropagation()
      props.onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [props.onClose])

  // The keyboard goes into the dialog when it opens, stays inside while it is open, and goes back
  // to where it was when it closes. Without this, a key that opens it (Ctrl+,) leaves the keyboard in
  // the chat or terminal behind it, where typing and Tab still act.
  useEffect(() => {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!dialog.current?.contains(document.activeElement)) dialog.current?.focus()
    return () => {
      const now = document.activeElement
      // Not when the person has put the keyboard somewhere else since.
      if (back?.isConnected && (!now || now === document.body || now.closest('.modal-backdrop'))) back.focus()
    }
  }, [])
  const keepTabInside = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing) return
    // A dialog opened from the settings (the setting's own) takes the keys itself.
    if ((e.target as HTMLElement).closest('dialog[open]')) return
    const stops = [...(dialog.current?.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary, [tabindex]') ?? [])]
      .filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0)
    if (!stops.length) return
    const at = stops.indexOf(document.activeElement as HTMLElement)
    const last = stops.length - 1
    if (e.shiftKey ? at <= 0 : at === last) {
      e.preventDefault()
      stops[e.shiftKey ? last : 0]!.focus()
    }
  }

  return (
    <div className="modal-backdrop centered" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <section ref={dialog} className="modal settings" role="dialog" aria-modal="true" aria-labelledby="settings-title" tabIndex={-1} onKeyDown={keepTabInside}>
        <header className="modal-head">
          <h1 id="settings-title">{t('Settings')}</h1>
          <button className="mini" aria-label={t('Close settings')} title={t('Close settings')} onClick={props.onClose}>
            ×
          </button>
        </header>
        <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
          <SettingsBody state={props.state} update={props.update} />
        </Suspense>
      </section>
    </div>
  )
}
