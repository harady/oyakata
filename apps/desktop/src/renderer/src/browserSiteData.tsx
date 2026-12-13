import { useEffect, useId, useRef, useState } from 'react'
import type { BrowserSiteDataResult } from '../../shared/api'
import { t } from './i18n'

export function BrowserSiteDataDialog(props: (
  { guestId: number; origin: string; profiles?: never } | { guestId?: never; origin?: never; profiles?: readonly string[] }
) & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const site = props.origin
  const action = site ? 'Clear site data' : 'Clear browser cookies'
  const [cookies, setCookies] = useState(false)
  const [status, setStatus] = useState<'ready' | 'clearing' | BrowserSiteDataResult>('ready')
  useEffect(() => { dialog.current?.showModal() }, [])

  const clear = async () => {
    if (status !== 'ready' && status !== 'failed') return
    setStatus('clearing')
    const operation = props.origin === undefined
      ? window.oyakata.clearBrowserCookies([...(props.profiles ?? [])])
      : window.oyakata.clearBrowserSiteData(props.guestId, props.origin, cookies)
    const result = await operation.catch(() => 'failed' as const)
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
      <header className="modal-head"><h1 id={title}>{t(action)}</h1></header>
      {site && <p className="browser-site-origin"><strong>{site}</strong></p>}
      {status === 'cleared' ? (
        <p role="status">{t(site ? 'Site data cleared.' : 'Browser cookies cleared.')}</p>
      ) : status === 'site-changed' ? (
        <p role="alert">{t('The tab has moved to a different site. Open the menu again to clear its data.')}</p>
      ) : (
        <>
          <p>{t(site ? 'Remove saved storage for this site in the built-in browser?' : 'Remove cookies for every site in the built-in browser? This may sign you out of sites.')}</p>
          {site && <label className="browser-site-cookies">
            <input type="checkbox" checked={cookies} disabled={clearing} onChange={(e) => setCookies(e.target.checked)} />
            {t('Also clear cookies')}
          </label>}
          {cookies && <p>{t('Clearing cookies may sign you out of this site. Other pages that share its cookies may also be affected.')}</p>}
          {status === 'failed' && <p role="alert">{t(site ? 'Could not finish clearing the selected site data.' : 'Could not clear browser cookies.')}</p>}
        </>
      )}
      <footer>
        <button type="button" disabled={clearing} onClick={props.onClose} autoFocus>{t(finished ? 'Close' : 'Cancel')}</button>
        {!finished && <button type="button" className="primary" disabled={clearing} onClick={() => void clear()}>{t(clearing ? 'Clearing…' : action)}</button>}
      </footer>
    </dialog>
  )
}
