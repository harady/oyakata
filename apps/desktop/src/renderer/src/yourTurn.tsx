// "Your turn": the sessions waiting for the person (see core's yourTurn.ts), answered one after
// another in one box. The first is open with its answer's last lines and the way to answer it; once
// answered it leaves the list and the next one opens. The answers are those of the chat.

import { useEffect, useState, type KeyboardEvent } from 'react'
import { vendorById, type TurnItem } from '@oyakata/core'
import { AgentMark } from './agentMark'
import * as approvals from './approvals'
import { ApprovalCard, PlanCard, QuestionCard } from './chatCards'
import { t } from './i18n'
import { Overlay } from './palettes'
import { useSendWithModifierEnter } from './sendKeyChoice'
import { takeUp } from './takeUp'
import * as terminals from './terminalPool'
import { agoText } from './usage'

/** The lines of the last answer shown: enough to see what is asked, not the whole of it. */
const LAST_LINES = 8
const LAST_CHARS = 700

function endOf(text: string): string {
  const lines = text.trim().split('\n')
  const end = lines.slice(-LAST_LINES).join('\n').slice(-LAST_CHARS)
  return end.length < text.trim().length ? `…${end}` : end
}

// What is written for each session and not yet sent, kept while the box is closed (while the app runs).
const drafts = new Map<string, string>()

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
                  <button type="button" className="mini" onClick={() => props.onOpen(item)}>{t('Open')}</button>
                </div>
                {expanded && (
                  <Answer
                    key={session.id}
                    item={item}
                    onSent={() => {
                      props.onSent(item)
                      setPicked(null)
                    }}
                    onOpen={() => props.onOpen(item)}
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

/** The open session: how its last answer ends, and the way to answer it. */
function Answer(props: { item: TurnItem; onSent: () => void; onOpen: () => void }) {
  const { session, status } = props.item
  const [draft, setDraft] = useState(() => drafts.get(session.id) ?? '')
  const write = (text: string) => {
    if (text) drafts.set(session.id, text)
    else drafts.delete(session.id)
    setDraft(text)
  }
  const [last, setLast] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const modifierSends = useSendWithModifierEnter()
  const approval = approvals.useApproval(session.id, status === 'needs-approval')
  // The box shows this session's questions as its chat does, so those that wait for a chat come here.
  approvals.useChatShown(session.id)
  const label = vendorById(session.vendor).label

  useEffect(() => {
    let live = true
    void window.oyakata.lastAnswer(session.id).then((text) => live && setLast(text), () => {})
    return () => { live = false }
  }, [session.id, props.item.since])

  // A question or a plan asked in the terminal is answered by keys typed there.
  const byKeys = !!approval && !approval.viaStream && (!!approval.questions?.length || approval.plan !== undefined)
  useEffect(() => {
    if (byKeys) void takeUp(session)
  }, [byKeys, session.id])

  const send = async () => {
    const text = draft
    if (!text.trim() || busy) return
    setBusy(true)
    setFailed(false)
    const ok = (await takeUp(session)) && (await terminals.sendMessage(session.id, text, session.vendor))
    setBusy(false)
    if (ok) {
      write('')
      props.onSent()
    } else setFailed(true)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return
    const modifier = e.ctrlKey || e.metaKey
    if (modifierSends ? !modifier : e.shiftKey) return
    e.preventDefault()
    void send()
  }

  return (
    <div className="turn-answer">
      {last && <pre className="turn-last">{endOf(last)}</pre>}
      {approval?.questions?.length ? (
        <QuestionCard key={approval.id} sessionId={session.id} questions={approval.questions} label={label}
          streamApproval={approval.viaStream ? approval : undefined} onShowTerminal={props.onOpen} />
      ) : approval?.plan !== undefined ? (
        <PlanCard key={approval.id} sessionId={session.id} plan={approval.plan} label={label}
          streamApproval={approval.viaStream ? approval : undefined} onShowTerminal={props.onOpen} />
      ) : approval && !approval.answerInTerminal ? (
        <ApprovalCard key={approval.id} request={approval} label={label} onShowTerminal={props.onOpen} />
      ) : status === 'needs-approval' ? (
        <p className="turn-note" role="status">{t('{agent} is asking for your approval. Answer it in the terminal.', { agent: label })}</p>
      ) : (
        <div className="turn-write">
          <textarea rows={3} autoFocus value={draft} aria-label={t('Reply to {title}', { title: session.title })}
            placeholder={t('Write a reply ({key} sends)', { key: !modifierSends ? 'Enter' : window.oyakata.platform === 'darwin' ? '⌘+Enter' : 'Ctrl+Enter' })}
            onChange={(e) => write(e.currentTarget.value)} onKeyDown={onKeyDown} />
          <button type="button" className="primary" disabled={busy || !draft.trim()} onClick={() => void send()}>{t('Send')}</button>
        </div>
      )}
      {failed && <p className="warn" role="status">{t('It could not be sent. Open the session and send it there.')}</p>}
    </div>
  )
}
