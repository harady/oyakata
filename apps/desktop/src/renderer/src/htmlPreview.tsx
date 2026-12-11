import { fileAddress } from '@oyakata/core'
import { useEffect, useRef, useState } from 'react'
import { openInBrowser } from './browserOpen'
import { t } from './i18n'

export function HtmlPreview({ path }: { path: string }) {
  const holder = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const container = holder.current!
    let live = true
    let token: string | undefined
    let view: (HTMLElement & { reload?: () => void }) | undefined
    const unlisten = window.oyakata.onHtmlPreviewChanged(changed => {
      if (changed !== token) return
      try { view?.reload?.() } catch { /* not attached yet */ }
    })
    void window.oyakata.openHtmlPreview(path).then(grant => {
      if (!grant) {
        if (live) setFailed(true)
        return
      }
      if (!live) return window.oyakata.closeHtmlPreview(grant.token)
      token = grant.token
      view = document.createElement('webview') as HTMLElement & { reload?: () => void }
      view.setAttribute('partition', 'oyakata-html-preview')
      view.setAttribute('src', grant.url)
      view.setAttribute('aria-label', t('HTML preview'))
      view.addEventListener('did-fail-load', () => setFailed(true))
      container.appendChild(view)
      setAvailable(true)
    })
    return () => {
      live = false
      unlisten()
      view?.remove()
      if (token) window.oyakata.closeHtmlPreview(token)
    }
  }, [path])
  return (
    <div className="html-preview">
      {available && (
        <div className="html-preview-tools">
          <button className="mini" onClick={() => openInBrowser(fileAddress(path))}>{t('Open in Oyakata browser')}</button>
        </div>
      )}
      <div className="html-preview-page" ref={holder}>
        {failed && <p className="changes-none">{t('This preview could not be opened.')}</p>}
      </div>
    </div>
  )
}
