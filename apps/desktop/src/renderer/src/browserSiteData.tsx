import { useEffect, useId, useRef, useState } from 'react'
import type { BrowserSiteDataResult } from '../../shared/api'
import { t } from './i18n'

export function BrowserSiteDataDialog(props: { guestId: number; origin: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [cookies, setCookies] = useState(false)
  const [status, setStatus] = useState<'ready' | 'clearing' | BrowserSiteDataResult>('ready')
  useEffect(() => { dialog.current?.showModal() }, [])

  const clear = async () => {
    if (status !== 'ready' && status !== 'failed') return
    setStatus('clearing')
    const result = await window.oyakata.clearBrowserSiteData(props.guestId, props.origin, cookies).catch(() => 'failed' as const)
    setStatus(result)
  }

  const clearing = status === 'clearing'
  const finished = status === 'cleared' || status === 'site-changed'
  return (
    <dialog
      ref={dialog}
      className="modal browser-site-data"
      aria-labelledby={title}
      onCancel={(e) => {
        e.preventDefault()
        if (!clearing) props.onClose()
      }}
    >
      <header className="modal-head"><h1 id={title}>{t('Clear site data')}</h1></header>
      <p className="browser-site-origin"><strong>{props.origin}</strong></p>
      {status === 'cleared' ? (
        <p role="status">{t('Site data cleared.')}</p>
      ) : status === 'site-changed' ? (
        <p role="alert">{t('The tab has moved to a different site. Open the menu again to clear its data.')}</p>
      ) : (
        <>
          <p>{t('Remove saved storage for this site in the built-in browser?')}</p>
          <label className="browser-site-cookies">
            <input type="checkbox" checked={cookies} disabled={clearing} onChange={(e) => setCookies(e.target.checked)} />
            {t('Also clear cookies')}
          </label>
          {cookies && <p>{t('Clearing cookies may sign you out of this site. Other pages that share its cookies may also be affected.')}</p>}
          {status === 'failed' && <p role="alert">{t('Could not finish clearing the selected site data.')}</p>}
        </>
      )}
      <footer>
        <button type="button" disabled={clearing} onClick={props.onClose} autoFocus>{t(finished ? 'Close' : 'Cancel')}</button>
        {!finished && <button type="button" className="primary" disabled={clearing} onClick={() => void clear()}>{t(clearing ? 'Clearing…' : 'Clear site data')}</button>}
      </footer>
    </dialog>
  )
}
