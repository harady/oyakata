// The sessions of the person's other computers open in a tab here, under a heading for each in the
// sidebar: what waits for the person first, then the latest. A click opens that chat in the
// computer's tab. Only their names and states, as their pages tell them (see computerList.ts).

import { useState } from 'react'
import { vendorById, type AttentionSummary, type BrowserPage, type ComputerListSession, type VendorId } from '@oyakata/core'
import { AgentMark } from './agentMark'
import { ArrowIcon, AttentionBadge, StatusBadge } from './badges'
import { useComputerLists } from './computerList'
import { t } from './i18n'

/** Shown before Show more. */
const FIRST_ROWS = 10

/** Waits for the person: asks, or has finished and is not seen yet. */
const waitsForYou = (s: ComputerListSession) => s.status === 'needs-approval' || (s.unread && s.status !== 'working' && s.status !== 'background')

/** Those waiting first, the longest waiting at the top; then the rest, the latest first. */
export function computerRows(sessions: readonly ComputerListSession[]): ComputerListSession[] {
  const waiting = sessions.filter(waitsForYou).sort((a, b) => a.since - b.since)
  const rest = sessions.filter((s) => !waitsForYou(s)).sort((a, b) => b.since - a.since)
  return [...waiting, ...rest]
}

export function ComputerSessions(props: {
  /** The other computers' pages this window keeps loaded. */
  pages: readonly BrowserPage[]
  waiting: ReadonlyMap<string, AttentionSummary>
  nameOf: (computer: string) => string
  isFolded: (key: string) => boolean
  toggleFolded: (key: string) => void
  onOpen: (pageId: string, sessionId: string) => void
}) {
  const told = useComputerLists(props.pages.map((p) => p.id))
  const [moreShown, setMoreShown] = useState<ReadonlySet<string>>(new Set())
  // One heading for a computer, however many tabs it has: the page that told something.
  const computers = [...new Set(props.pages.map((p) => p.computer!))].map((computer) => {
    const pages = props.pages.filter((p) => p.computer === computer)
    const page = pages.find((p) => told.has(p.id)) ?? pages[0]!
    return { computer, page, told: told.get(page.id) }
  })
  return computers.map(({ computer, page, told: what }) => {
    const name = props.nameOf(computer)
    const key = `section:computer:${computer}`
    const folded = props.isFolded(key)
    const list = what && 'list' in what ? what.list : null
    const live = list?.live === true
    const rows = list ? computerRows(list.sessions) : []
    const more = moreShown.has(computer)
    const shown = more ? rows : rows.slice(0, FIRST_ROWS)
    const summary = props.waiting.get(page.id)
    return (
      <section key={computer} className="side-section computer-sessions" aria-label={name}>
        <div className="section-head">
          <button className="section-toggle" aria-expanded={!folded} onClick={() => props.toggleFolded(key)}>
            <span className="chevron" aria-hidden="true">{folded ? '›' : '⌄'}</span>
            <span className="section-name">{name}</span>
            {list && !live && <span className="section-current">{t('Reconnecting…')}</span>}
          </button>
          {live && summary && <AttentionBadge summary={summary} />}
        </div>
        {!folded && what && 'old' in what && <p className="hint computer-old">{t('To list them, update Oyakata on {name}.', { name })}</p>}
        {!folded && shown.length > 0 && (
          <ul className={`sessions${live ? '' : ' unreached'}`}>
            {shown.map((s) => {
              const vendor = vendorById(s.vendor as VendorId)
              // One with no name is told by its agent, as far as this app knows it.
              const title = s.title || (vendor.id === s.vendor ? vendor.label : s.vendor)
              return (
                <li key={s.id}>
                  <button className={`session${live && s.unread ? ' unread' : ''}`} title={title} onClick={() => props.onOpen(page.id, s.id)}>
                    <span className="s-line">
                      <AgentMark vendor={s.vendor as VendorId} size={14} />
                      <span className="s-title">{title}</span>
                      {s.projectName && <span className="s-project">{s.projectName}</span>}
                      {live && s.status && <StatusBadge status={s.status} short />}
                    </span>
                  </button>
                </li>
              )
            })}
            {rows.length > FIRST_ROWS && (
              <li className="more-sessions">
                <button type="button" aria-expanded={more} onClick={() => setMoreShown((all) => {
                  const next = new Set(all)
                  if (!next.delete(computer)) next.add(computer)
                  return next
                })}>
                  {more ? t('Show less') : t('Show more ({n})', { n: rows.length - FIRST_ROWS })}
                  <ArrowIcon up={more} />
                </button>
              </li>
            )}
          </ul>
        )}
      </section>
    )
  })
}
