import { useEffect, useId, useRef, useState } from 'react'
import type { BrowsingRange } from '@oyakata/core'
import type { BrowserSiteDataResult, BrowserStorageType } from '../../shared/api'
import { t } from './i18n'

const storageLabels = { cookies: 'Cookies', cache: 'Cached images and files', siteData: 'Site data' } as const

export function BrowserSiteDataDialog(props: (
  { guestId: number; origin: string } | { origin?: never; onClearHistory: (range: BrowsingRange) => void }
) & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const site = props.origin
  const action = site ? 'Clear site data' : 'Clear browsing data'
  const [cookies, setCookies] = useState(false)
  const [range, setRange] = useState<BrowsingRange>('all')
  const [history, setHistory] = useState(false)
  const [storage, setStorage] = useState<BrowserStorageType[]>([])
  const canClear = !!site || history || (range === 'all' && storage.length > 0)
  const [status, setStatus] = useState<'ready' | 'clearing' | BrowserSiteDataResult>('ready')
  useEffect(() => { dialog.current?.showModal() }, [])

  const clear = async () => {
    if (!canClear || (status !== 'ready' && status !== 'failed')) return
    setStatus('clearing')
    try {
      if (props.origin !== undefined) {
        setStatus(await window.oyakata.clearBrowserSiteData(props.guestId, props.origin, cookies))
        return
      }
      if (range === 'all' && storage.length && await window.oyakata.clearBrowserStorage(range, storage) !== 'cleared') {
        setStatus('failed')
        return
      }
      if (history) props.onClearHistory(range)
      setStatus('cleared')
    } catch {
      setStatus('failed')
    }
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
        <p role="status">{t(site ? 'Site data cleared.' : 'Browsing data cleared.')}</p>
      ) : status === 'site-changed' ? (
        <p role="alert">{t('The tab has moved to a different site. Open the menu again to clear its data.')}</p>
      ) : (
        <>
          {site ? <>
            <p>{t('Remove saved storage for this site in the built-in browser?')}</p>
            <label className="browser-site-cookies">
              <input type="checkbox" checked={cookies} disabled={clearing} onChange={(e) => setCookies(e.target.checked)} />
              {t('Also clear cookies')}
            </label>
            {cookies && <p>{t('Clearing cookies may sign you out of this site. Other pages that share its cookies may also be affected.')}</p>}
          </> : <fieldset className="browser-data-options" disabled={clearing}>
            <label>{t('Time range')}
              <select value={range} onChange={(e) => {
                setRange(e.target.value as BrowsingRange)
                if (e.target.value !== 'all') setStorage([])
              }}>
                <option value="hour">{t('Last hour')}</option>
                <option value="day">{t('Last 24 hours')}</option>
                <option value="week">{t('Last 7 days')}</option>
                <option value="all">{t('All time')}</option>
              </select>
            </label>
            <label><input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} />{t('Browsing history')}</label>
            <small>{t('Recent local pages across all workbenches. Undated entries are only cleared for All time.')}</small>
            {(Object.keys(storageLabels) as BrowserStorageType[]).map((type) => (
              <label key={type}>
                <input type="checkbox" disabled={range !== 'all'} checked={storage.includes(type)}
                  onChange={(e) => setStorage(e.target.checked ? [...storage, type] : storage.filter((item) => item !== type))} />
                {t(storageLabels[type])}
              </label>
            ))}
            <small>{t(range === 'all' ? 'Applies to all built-in browser profiles. Clearing cookies or site data may sign you out.' : 'Cookies, cache and site data can only be cleared for All time.')}</small>
          </fieldset>}
          {status === 'failed' && <p role="alert">{t(site ? 'Could not finish clearing the selected site data.' : 'Could not finish clearing the selected browsing data.')}</p>}
        </>
      )}
      <footer>
        <button type="button" disabled={clearing} onClick={props.onClose} autoFocus>{t(finished ? 'Close' : 'Cancel')}</button>
        {!finished && <button type="button" className="primary" disabled={clearing || !canClear} onClick={() => void clear()}>{t(clearing ? 'Clearing…' : action)}</button>}
      </footer>
    </dialog>
  )
}
