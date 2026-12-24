import { useState } from 'react'
import type { BrowserAccessAnswer, BrowserAccessRequest } from '@oyakata/core'
import { t } from './i18n'
import * as access from './browserAccess'

/**
 * The card an agent's use of a site in its browser tab shows, unless the site is allowed already (see
 * main/agentBrowser.ts). With full access it is asked once, for the tab and any site.
 */
export function BrowserAccessCard(props: { request: BrowserAccessRequest; label: string }) {
  const [busy, setBusy] = useState(false)
  const give = (answer: BrowserAccessAnswer) => {
    setBusy(true)
    void access.answerBrowserAccess(props.request, answer).finally(() => setBusy(false))
  }
  const { site, from, cookies } = props.request
  const name = !site ? '' : site.local ? t('the pages of this computer (localhost)') : site.name
  const title = site ? t('{agent} asks to use {site}', { agent: props.label, site: name }) : t('{agent} asks to use a browser tab', { agent: props.label })
  const [before, after] = site ? title.split(name, 2) : [title]
  return (
    <div className="approval secret-card" role="alertdialog" aria-label={title}>
      <div className="approval-head">
        <span className="approval-mark" aria-hidden>
          🌐
        </span>
        <span className="browser-site-title">{before}{site && <b>{name}</b>}{after}</span>
      </div>
      {from && <div className="approval-summary">{t('The tab came here from {site}.', { site: from === 'localhost' ? t('the pages of this computer (localhost)') : from })}</div>}
      <div className="approval-summary">
        {!site
          ? t('It runs with full access: from here on it can read, press and fill things on any site without asking. The tab is signed in to the same sites as the other tabs of the browser. It never fills a password, and stops when you use the tab.')
          : site.local
            ? t('It can read the pages running on this computer, press and fill things in them, and take pictures of them. It never fills a password, and stops when you use the tab.')
            : t('It can read this site’s pages, press and fill things in them, and take pictures of them. It never fills a password, and stops when you use the tab.')}
      </div>
      {cookies && <div className="approval-summary browser-site-own">{t('The browser holds cookies of this site. If you are signed in there, the agent acts as you.')}</div>}
      <div className="approval-actions">
        <button type="button" className="primary" disabled={busy} onClick={() => give('chat')}>
          {t('Allow in this chat')}
        </button>
        {site && !site.local && (
          <button type="button" className="mini" disabled={busy} title={t('Until the tab loads another page, or this one again')} onClick={() => give('once')}>
            {t('Allow once')}
          </button>
        )}
        <button type="button" className="mini" disabled={busy} onClick={() => give('decline')}>
          {t('Decline')}
        </button>
      </div>
    </div>
  )
}
