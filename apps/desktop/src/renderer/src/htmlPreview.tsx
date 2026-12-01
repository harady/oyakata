import { useEffect, useRef, useState } from 'react'
import { t } from './i18n'

export function HtmlPreview({ path }: { path: string }) {
  const holder = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const container = holder.current!
    let live = true
    let token: string | undefined
    let view: HTMLElement | undefined
    void window.oyakata.openHtmlPreview(path).then(grant => {
      if (!grant) {
        if (live) setFailed(true)
        return
      }
      if (!live) return window.oyakata.closeHtmlPreview(grant.token)
      token = grant.token
      view = document.createElement('webview')
      view.setAttribute('partition', 'oyakata-html-preview')
      view.setAttribute('src', grant.url)
      view.setAttribute('aria-label', t('HTML preview'))
      view.addEventListener('did-fail-load', () => setFailed(true))
      container.appendChild(view)
    })
    return () => {
      live = false
      view?.remove()
      if (token) window.oyakata.closeHtmlPreview(token)
    }
  }, [path])
  return <div className="html-preview" ref={holder}>{failed && <p className="changes-none">{t('This preview could not be opened.')}</p>}</div>
}
