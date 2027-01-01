// The open session of "Your turn": how its last answer ends, and the way to answer it, with the
// chat's own cards for an approval, a question, a plan, a secret or a browser tab. The computer's box
// (yourTurn.tsx) and the phone's page (mobile/main.tsx) both show it; each says how a reply gets to
// the agent. (A secret and a browser tab are answered on the computer alone: the phone hears of neither.)

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { keysForPlatform, vendorById, type SessionStatus, type VendorId } from '@oyakata/core'
import { onSentAnswer, turnDrafts as drafts } from './answerDrafts'
import * as approvals from './approvals'
import { useBrowserAccess } from './browserAccess'
import { BrowserAccessCard } from './browserAccessCard'
import { ApprovalCard, PlanCard, QuestionCard } from './chatCards'
import { chatTerminal } from './chatTerminal'
import { FolderTrustWait } from './folderTrustWait'
import { t } from './i18n'
import { McpAskCard } from './mcpAskCard'
import { ScheduleHereCard, useScheduleHereAsk } from './scheduleHereCard'
import { SecretCard } from './secretCard'
import { useSecretRequest } from './secrets'
import { useSendWithModifierEnter } from './sendKeyChoice'

/** The lines of the last answer shown: enough to see what is asked, not the whole of it. */
const LAST_LINES = 8
const LAST_CHARS = 700

function endOf(text: string): string {
  const lines = text.trim().split('\n')
  const end = lines.slice(-LAST_LINES).join('\n').slice(-LAST_CHARS)
  return end.length < text.trim().length ? `…${end}` : end
}

export function TurnAnswer(props: {
  session: { id: string; vendor: VendorId; title: string; endedMidway?: true }
  status: SessionStatus
  /** When it started waiting: a new answer is read when this changes. */
  since: number
  /** Gets a reply to the agent; whether it went. */
  send: (text: string) => Promise<boolean>
  onSent: () => void
  /** Makes the session ready to take the keys a question asked in its terminal is answered by. */
  ready?: () => void
  /** Where an approval's "Show terminal" goes, where there is a terminal to show. */
  onShowTerminal?: () => void
  autoFocus?: boolean
}) {
  const { session, status, ready } = props
  const [draft, setDraft] = useState(() => drafts.get(session.id) ?? '')
  const [last, setLast] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  /** The words it could not be told to have sent. */
  const unsent = useRef('')
  // Found to have gone later: the box lets go of it, and no longer says it was not sent.
  useEffect(() => onSentAnswer((id, text) => {
    if (id !== session.id) return
    setDraft(drafts.get(id) ?? '')
    if (unsent.current === text) setFailed(false)
  }), [session.id])
  const modifierSends = useSendWithModifierEnter()
  const approval = approvals.useApproval(session.id, status === 'needs-approval')
  const justAnswered = approvals.useJustAnswered(session.id)
  // The box shows this session's questions as its chat does, so those that wait for a chat come here.
  approvals.useChatShown(session.id)
  const secretRequest = useSecretRequest(session.id)
  const scheduleAsk = useScheduleHereAsk(session.id)
  const browserAccess = useBrowserAccess(session.id)
  const label = vendorById(session.vendor).label
  const trustFolder = chatTerminal().waitsForTrustOf?.(session.id)

  const write = (text: string) => {
    if (text) drafts.set(session.id, text)
    else drafts.delete(session.id)
    setDraft(text)
  }

  useEffect(() => {
    let live = true
    void window.oyakata.lastAnswer(session.id).then((text) => live && setLast(text ?? ''), () => {})
    return () => { live = false }
  }, [session.id, props.since])

  // A question or a plan asked in the terminal is answered by keys typed there.
  const byKeys = !!approval && !approval.viaStream && (!!approval.questions?.length || approval.plan !== undefined)
  useEffect(() => {
    if (byKeys) ready?.()
  }, [byKeys, session.id])

  const send = async () => {
    if (!draft.trim() || busy) return
    setBusy(true)
    setFailed(false)
    const ok = await props.send(draft).catch(() => false)
    setBusy(false)
    if (ok) {
      // The box may have been edited or opened again while the session was starting.
      drafts.delete(session.id, draft)
      setDraft(drafts.get(session.id) ?? '')
      props.onSent()
    } else {
      unsent.current = draft
      setFailed(true)
    }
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
      {secretRequest && <SecretCard key={secretRequest.id} request={secretRequest} label={label} />}
      {browserAccess && <BrowserAccessCard key={browserAccess.id} request={browserAccess} label={label} />}
      {scheduleAsk && <ScheduleHereCard key={scheduleAsk.id} ask={scheduleAsk} />}
      {approval?.mcpAsk ? (
        <McpAskCard key={approval.id} request={approval} ask={approval.mcpAsk} />
      ) : approval?.questions?.length ? (
        <QuestionCard key={approval.id} promptId={approval.id} sessionId={session.id} questions={approval.questions} label={label}
          subagent={approval.subagent}
          streamApproval={approval.viaStream ? approval : undefined} onShowTerminal={props.onShowTerminal} />
      ) : approval?.plan !== undefined ? (
        <PlanCard key={approval.id} promptId={approval.id} sessionId={session.id} plan={approval.plan} label={label}
          subagent={approval.subagent}
          streamApproval={approval.viaStream ? approval : undefined} onShowTerminal={props.onShowTerminal} />
      ) : approval && !approval.answerInTerminal ? (
        <ApprovalCard key={approval.id} request={approval} label={label} onShowTerminal={props.onShowTerminal} />
      ) : secretRequest || browserAccess || scheduleAsk ? null : trustFolder ? (
        <FolderTrustWait folder={trustFolder} />
      ) : status === 'needs-approval' ? (
        <p className="turn-note" role="status">
          {justAnswered
            ? t('Answer sent.')
            : chatTerminal().remote
              ? t('{agent} is asking for your approval. Answer it on the computer.', { agent: label })
              : props.onShowTerminal
                ? t('{agent} is asking for your approval. Answer it in the terminal.', { agent: label })
                : t('{agent} is asking for your approval. Answer it in the chat.', { agent: label })}
        </p>
      ) : (
        <>
        {status === 'exited' && <p className="turn-note">{t(session.endedMidway ? '{agent} stopped before finishing. Your message starts it again.' : '{agent} is not running. Your message starts it again.', { agent: label })}</p>}
        <div className="turn-write">
          <textarea rows={3} autoFocus={props.autoFocus} value={draft} aria-label={t('Reply to {title}', { title: session.title })}
            placeholder={t('Write a reply ({key} sends)', { key: !modifierSends ? 'Enter' : keysForPlatform('Ctrl+Enter') })}
            onChange={(e) => write(e.currentTarget.value)} onKeyDown={onKeyDown} />
          <button type="button" className="primary" disabled={busy || !draft.trim()} onClick={() => void send()}>{t('Send')}</button>
        </div>
        </>
      )}
      {failed && <p className="warn" role="status">{t('It could not be sent. Open the session and send it there.')}</p>}
    </div>
  )
}
