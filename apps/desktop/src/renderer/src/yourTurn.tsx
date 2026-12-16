// "Your turn": the sessions waiting for the person (see core's yourTurn.ts), answered one after
// another in one box. The first is open with its answer's last lines and the way to answer it; once
// answered it leaves the list and the next one opens. The answers are those of the chat.

import { useState } from 'react'
import { vendorById, type TurnItem } from '@oyakata/core'
import { AgentMark } from './agentMark'
import { t } from './i18n'
import { Overlay } from './palettes'
import { takeUp } from './takeUp'
import * as terminals from './terminalPool'
import { TurnAnswer } from './turnAnswer'
import { agoText } from './usage'

export function YourTurn(props: { items: readonly TurnItem[]; onSent: (item: TurnItem) => void; onOpen: (item: TurnItem) => void; onClose: () => void }) {
  const [picked, setPicked] = useState<string | null>(null)
  const { items } = props
  const open = items.find((item) => item.session.id === picked) ?? items[0]
  const now = Date.now()
  return (
    <Overlay label={t('Your turn')} className="your-turn" onClose={props.onClose}>
      <div className="palette-head">
        <h1>{t('Your turn')}</h1>
        <button type="button" className="mini" onClick={props.onClose}>{t('Close')}</button>
      </div>
      {items.length === 0 ? <p className="palette-empty">{t('Nothing is waiting for you.')}</p> : (
        <ol className="turn-list">
          {items.map((item) => {
            const { session } = item
            const expanded = item === open
            return (
              <li key={session.id} className={expanded ? 'open' : ''}>
                <div className="turn-row">
                  <button type="button" className="turn-pick" aria-expanded={expanded} onClick={() => setPicked(session.id)}>
                    <AgentMark vendor={session.vendor} size={16} />
                    <span className="turn-title">{session.title}</span>
                    <span className="turn-meta">{[item.workbenchName, vendorById(session.vendor).label, agoText(item.since, now)].filter(Boolean).join(' · ')}</span>
                  </button>
                  {/* Only a finished turn: an approval or a question waits until it is answered. A reply begun is kept (see turnAnswer.tsx). */}
                  {item.status !== 'needs-approval' && (
                    <button type="button" className="mini" onClick={(e) => {
                      // The button goes with its row: the keyboard stays in the box (a reply that opens next takes it).
                      e.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus()
                      window.oyakata.setUnread(session.id, false)
                      if (expanded) setPicked(null)
                    }}>{t('Mark as read')}</button>
                  )}
                  <button type="button" className="mini" onClick={() => props.onOpen(item)}>{t('Open')}</button>
                </div>
                {expanded && (
                  <TurnAnswer
                    key={session.id}
                    session={session}
                    status={item.status}
                    since={item.since}
                    autoFocus
                    send={async (text) => (await takeUp(session)) && (await terminals.sendMessage(session.id, text, session.vendor))}
                    ready={() => void takeUp(session)}
                    onShowTerminal={() => props.onOpen(item)}
                    onSent={() => {
                      props.onSent(item)
                      setPicked(null)
                    }}
                  />
                )}
              </li>
            )
          })}
        </ol>
      )}
    </Overlay>
  )
}
