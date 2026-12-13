import { useState } from 'react'
import type { BrowserAccessRequest } from '@oyakata/core'
import { t } from './i18n'
import * as access from './browserAccess'

/**
 * The card an agent's first use of a browser tab shows (see main/agentBrowser.ts). It is asked once
 * for the session; the tab it opens is marked while the agent works on it.
 */
export function BrowserAccessCard(props: { request: BrowserAccessRequest; label: string }) {
  const [busy, setBusy] = useState(false)
  const give = (allow: boolean) => {
    setBusy(true)
    void access.answerBrowserAccess(props.request, allow).finally(() => setBusy(false))
  }
  return (
    <div className="approval secret-card" role="alertdialog" aria-label={t('{agent} asks to use a browser tab', { agent: props.label })}>
      <div className="approval-head">
        <span className="approval-mark" aria-hidden>
          🌐
        </span>
        <span>{t('{agent} asks to use a browser tab', { agent: props.label })}</span>
      </div>
      <div className="approval-summary">
        {t('It can open pages, read them, press and fill things in that tab, and take pictures of it. The tab is signed in to the same sites as the other tabs of the browser. It never fills a password, and stops when you use the tab.')}
      </div>
      <div className="approval-actions">
        <button type="button" className="primary" disabled={busy} onClick={() => give(true)}>
          {t('Allow in this chat')}
        </button>
        <button type="button" className="mini" disabled={busy} onClick={() => give(false)}>
          {t('Decline')}
        </button>
      </div>
    </div>
  )
}
