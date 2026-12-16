// One message of a chat's conversation: what the user sent (with what was pasted, and the offer to
// rewind to it), what the agent answered, and what a command printed.
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { parseHandoff, parseSessionMail, type ChatItem, type Session } from '@oyakata/core'
import { ChatFindTarget, Rewind, SentNow, UndoClear, type RewindRequest } from './chatContexts'
import { compactNumber } from './chatFormat'
import { CopyTextButton, MessageText } from './chatMarkdown'
import { chatTerminal } from './chatTerminal'
import { ChatImage, LineCounts, ThinkingRow, ToolRow } from './chatToolRows'
import { t } from './i18n'
import { standIn } from './ownWords'
import { SessionMailCard } from './sessionMailCard'
import { agoText } from './usage'

/** Text pasted into a message beside typed words: a card marked Pasted, its first lines until opened. */
function PastedText(props: { text: string }) {
  const [open, setOpen] = useState(false)
  const lines = props.text.split('\n').length
  return (
    // Only the head opens and closes it, so the pasted text can be selected and copied.
    <div className={`chat-pasted${open ? ' open' : ''}`}>
      <button type="button" className="chat-pasted-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="chat-pasted-tag">{t('Pasted')}</span>
        {lines > 1 && <span className="chat-pasted-lines">{t('{n} lines', { n: lines })}</span>}
        <span className="chat-pasted-toggle" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
      </button>
      <div className="chat-pasted-text" dir="auto">{props.text}</div>
    </div>
  )
}

type RewindMode = Extract<RewindRequest, { vendor: 'claude' }>['mode']

/** "Rewind to here" beside a message the user typed, offering what the agent's own rewind does. */
function RewindOffer(props: { item: Extract<ChatItem, { kind: 'user' }> }) {
  const rewind = useContext(Rewind)
  const [open, setOpen] = useState(false)
  const [doing, setDoing] = useState(false)
  const [failed, setFailed] = useState('')
  const { item } = props
  const codex = rewind?.vendor === 'codex'
  const point = codex ? item.codexTurnId : item.after
  const files = useMemo(() => (open && rewind ? rewind.filesSince(item.id) : []), [open, rewind, item.id])
  const busy = !!rewind?.busy
  // A turn begun while the menu is open (a message sent, one from another session) closes it.
  useEffect(() => {
    if (busy && !doing) {
      setOpen(false)
      setFailed('')
    }
  }, [busy, doing])
  if (!rewind || point === undefined) return null
  const text = item.parts ? item.parts.map((p) => p.text).join('\n') : item.text
  const close = () => {
    setOpen(false)
    setFailed('')
  }
  const go = (mode: RewindMode) => {
    setDoing(true)
    setFailed('')
    const request: RewindRequest = codex && point !== null
      ? { vendor: 'codex', beforeTurn: point, text }
      : { vendor: 'claude', mode, after: point, messageId: item.id, text }
    void rewind.go(request).then((why) => {
      setDoing(false)
      if (why) setFailed(why)
      else close()
    })
  }
  const choice = (mode: RewindMode, label: string, first = false) => (
    <button type="button" role="menuitem" autoFocus={first} disabled={doing || busy} onClick={() => go(mode)}>
      {label}
    </button>
  )
  return (
    <div className={`chat-rewind${open ? ' open' : ''}`}>
      <button
        type="button"
        className="chat-rewind-button"
        disabled={rewind.busy}
        title={rewind.busy ? t('Available when the chat is idle') : t('Rewind to here')}
        aria-label={t('Rewind to here')}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        ↶
      </button>
      {open && (
        <div className="chat-rewind-menu" role="menu" onKeyDown={(e) => e.key === 'Escape' && close()}>
          <p className="chat-rewind-note">
            {codex ? (item.images.length
                ? t('Continue in a new chat from before this message. Its text goes back into the box. Its pictures stay in the original chat.')
                : t('Continue in a new chat from before this message. Its text goes back into the box and the original chat is kept.'))
              : item.images.length
              ? t('Go on from before this message. Its text is put back in the box, but not its pictures. The conversation as it is now stays in the history.')
              : t('Go on from before this message, which is put back in the box. The conversation as it is now stays in the history.')}
          </p>
          {codex && <p className="chat-rewind-note">{t('Files stay as they are. Both chats use the same files.')}</p>}
          {files.length > 0 && (
            <div className="chat-rewind-files">
              <p className="chat-rewind-note">{t('Putting the code back changes these files:')}</p>
              <ul>
                {files.map((f) => (
                  <li key={f.path} title={f.path}>
                    <span className="chat-rewind-path">{f.path}</span> <LineCounts added={f.added} removed={f.removed} />
                  </li>
                ))}
              </ul>
              <p className="chat-rewind-note">{t('What a command (Bash) or a subagent changed, and folders made, removed or moved, are not put back.')}</p>
            </div>
          )}
          {files.length > 0 && choice('both', t('Restore code and conversation'), true)}
          {choice('conversation', t('Restore conversation'), files.length === 0)}
          {files.length > 0 && choice('code', t('Restore code'))}
          {!codex && point !== null && (
            <>
              <p className="chat-rewind-note">{t('Or continue in a new chat from before this message. Its text goes into the new chat\'s box, this chat is kept, and both use the same files.')}</p>
              {choice('fork', t('Continue in a new chat'))}
            </>
          )}
          <button type="button" role="menuitem" disabled={doing} onClick={close}>
            {t('Never mind')}
          </button>
          {failed && (
            <p className="chat-rewind-failed" role="alert">
              {failed}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * When a message was sent, beside its actions: the time since ("3 d ago"), counted again each time
 * the pointer or the keyboard comes onto the message, so no clock runs for it; the date and time
 * in full on hover.
 */
function SentTime(props: { at: number }) {
  const ref = useRef<HTMLTimeElement>(null)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const message = ref.current?.closest('.chat-user')
    if (!message) return
    const update = () => setNow(Date.now())
    message.addEventListener('pointerenter', update)
    message.addEventListener('focusin', update)
    return () => {
      message.removeEventListener('pointerenter', update)
      message.removeEventListener('focusin', update)
    }
  }, [])
  const when = new Date(props.at)
  return (
    <time ref={ref} className="chat-sent-at" dateTime={when.toISOString()} title={when.toLocaleString()}>
      {agoText(props.at, now)}
    </time>
  )
}

/** Finds the session a message came from by its name: what opens it, or null when it is gone. */
export const NO_SENDER = (): null => null
export const SenderOpener = createContext<(name: string) => (() => void) | null>(NO_SENDER)

/** Where the conversation was cleared, with the way back to it until the next message begins a new one. */
function ClearedLine() {
  const undo = useContext(UndoClear)
  return (
    <p className="chat-compaction">
      {t('Context cleared')}
      {undo && <button className="link-button chat-undo-clear" title={t('Go back to the conversation before /clear')} onClick={undo}>{t('Undo')}</button>}
    </p>
  )
}

export function ChatMessage(props: { item: ChatItem }) {
  const { item } = props
  const sentNow = useContext(SentNow)
  const findCurrent = useContext(ChatFindTarget) === item.id
  const openerFor = useContext(SenderOpener)
  switch (item.kind) {
    case 'user': {
      // A message another session sent is its own card, never the words of the person at the keyboard.
      const mail = item.images.length === 0 ? parseSessionMail(item.text) : null
      if (mail) {
        return (
          <div className="chat-mail-row" data-chat-find-current={findCurrent ? '' : undefined}>
            <SessionMailCard mail={mail} onOpenSender={openerFor(mail.from) ?? undefined} />
          </div>
        )
      }
      const handoff = item.images.length === 0 ? parseHandoff(item.text) : null
      if (handoff) {
        return (
          <div className="chat-mail-row" data-chat-find-current={findCurrent ? '' : undefined}>
            <SessionMailCard mail={handoff} handoff />
          </div>
        )
      }
      const copyable = !!item.text && !chatTerminal().remote
      return (
        <div className={`chat-user${sentNow.has(item.id) ? ' sent-now' : ''}`} data-chat-find-current={findCurrent ? '' : undefined}>
          {sentNow.has(item.id) && <span className="chat-sent-now-label">{t('Sent now')}</span>}
          {item.images.length > 0 && (
            <div className={`chat-images${item.images.length > 1 ? ' many' : ''}`}>
              {item.images.map((src, i) => (
                <ChatImage key={i} src={src} name={t('Pasted image {n}', { n: i + 1 })} />
              ))}
            </div>
          )}
          {item.parts
            ? item.parts.map((part, i) => (part.pasted ? <PastedText key={i} text={part.text} /> : <div key={i} className="chat-user-text" dir="auto">{part.text}</div>))
            : item.text && <div className="chat-user-text" dir="auto">{item.text}</div>}
          {copyable || item.at !== undefined ? <div className="chat-user-actions">
            {item.at !== undefined && <SentTime at={item.at} />}
            {copyable && <CopyTextButton label="Copy message" read={() => item.text} />}
            <RewindOffer item={item} />
          </div> : <RewindOffer item={item} />}
        </div>
      )
    }
    case 'text':
      return <MessageText text={item.text} quotable findCurrent={findCurrent} copy={!chatTerminal().remote && !!item.text} />
    case 'thinking':
      return <ThinkingRow id={item.id} text={item.text} />
    case 'tool':
      return <ToolRow tool={item} />
    case 'notice':
      // Where the conversation was compacted: one grey line, with how much it held before.
      if (item.compaction) {
        const from = item.compaction.fromTokens
        return <p className="chat-compaction">{from ? t('Session compacted · compacted from {tokens} tokens', { tokens: compactNumber(from) }) : t(item.text)}</p>
      }
      // How much of its context an agent had used (/context), where it does not say so itself.
      if (item.contextUsed) {
        const { used, size, percent } = item.contextUsed
        return <p className="chat-compaction">{t('Context used · {percent}% ({used} of {size} tokens)', { percent: String(percent), used: compactNumber(used), size: compactNumber(size) })}</p>
      }
      // Where it was cleared (/clear): one grey line, as where it was compacted.
      if (item.cleared) return <ClearedLine />
      return <p className="chat-notice">— {t(item.text, item.from ? { name: item.from } : undefined)} —</p>
    case 'command-output':
      // A report written in Markdown (what /context reports, with tables) is drawn as such.
      if (item.markdown) {
        return (
          <div className="chat-command-output report">
            <MessageText text={item.text} />
          </div>
        )
      }
      // Printed by a command such as /rename, in columns at times, so kept in a fixed-width face.
      return <pre className={`chat-command-output${item.isError ? ' error' : ''}`}>{item.isError ? standIn(item.text, t) : item.text}</pre>
  }
}
