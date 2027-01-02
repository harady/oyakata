// One message of a chat's conversation: what the user sent (with what was pasted, and the offer to
// rewind to it), what the agent answered, and what a command printed.
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { chatInput, contextReportStart, parseHandoff, parseItemAnswerMessage, parseBotWake, parsePullRequestAsk, parseSessionMail, isHere, withReply, type ChatItem, type FileToRestore, type Session } from '@oyakata/core'
import { ChatFindTarget, ChatLocation, ReplyTo, Rewind, SentNow, UndoClear, ClearedFor, type RewindRequest } from './chatContexts'
import { compactNumber, shortPath } from './chatFormat'
import { isReplyLocked, subscribeQueueing } from './chatDraft'
import { CopyTextButton, MessageText } from './chatMarkdown'
import { chatTerminal } from './chatTerminal'
import { ChatImage, LineCounts, ThinkingRow, ToolRow } from './chatToolRows'
import { dateLocale, t } from './i18n'
import { standIn } from './ownWords'
import { someNames } from './someNames'
import { FILES_KEPT_DAYS } from '../../shared/filesBefore'
import { SentPictures, usePictureLines, usePicturesByPath } from './sentPictures'
import { wordsShown } from '../../shared/chatFindText'
import { BotWakeCard, PullRequestAskCard, SessionMailCard } from './sessionMailCard'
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

function EditMessage(props: {
  text: string
  restored: boolean
  change: (text: string) => void
  images: boolean
  codex: boolean
  busy: boolean
  doing: boolean
  failed: string
  close: () => void
  send: (text: string) => void
}) {
  const box = useRef<HTMLTextAreaElement>(null)
  const [value, setValue] = useState(props.text)
  const text = chatInput(value)
  useEffect(() => {
    // A row coming back into view must not take focus or scroll the chat.
    if (props.restored) return
    box.current?.focus({ preventScroll: true })
    box.current?.parentElement?.scrollIntoView({ block: 'nearest' })
  }, [props.restored])
  return (
    <section className="chat-edit" aria-label={t('Editing message')} onKeyDown={(e) => {
      if (e.key !== 'Escape' || e.nativeEvent.isComposing || e.keyCode === 229) return
      e.preventDefault()
      e.stopPropagation()
      if (!props.doing) props.close()
    }}>
      <span className="chat-edit-label">{t('Editing message')}</span>
      <textarea ref={box} dir="auto" aria-label={t('Edit message')} value={value} readOnly={props.doing}
        onChange={(e) => { setValue(e.target.value); props.change(e.target.value) }} />
      <p className="hint">{props.codex
        ? t('Send in a new chat from before this message. Both chats use the same files.')
        : t('Rewind the conversation to before this message and send the edit. Files stay as they are.')}</p>
      {props.images && <p className="hint">{t('Pictures will not be sent again.')}</p>}
      {(props.failed || props.busy) && <p role="alert" className="chat-rewind-failed">{props.failed || t('Available when the chat is idle')}</p>}
      <footer>
        <button type="button" className="mini" disabled={props.doing} onClick={props.close}>{t('Cancel')}</button>
        <button type="button" className="primary" disabled={!text || props.busy || props.doing}
          onClick={() => text && props.send(text)}>{t('Send')}</button>
      </footer>
    </section>
  )
}

/** A sent message and its actions, replaced by a text box while editing. */
function SentMessage(props: { item: Extract<ChatItem, { kind: 'user' }>; children: ReactNode }) {
  const rewind = useContext(Rewind)
  const { folder } = useContext(ChatLocation)
  const replyTo = useContext(ReplyTo)
  const replyLocked = useSyncExternalStore(subscribeQueueing, () => !!replyTo && isReplyLocked(replyTo.sessionId))
  const [open, setOpen] = useState(false)
  const pencil = useRef<HTMLButtonElement>(null)
  const { item } = props
  const text = item.parts ? item.parts.map((p) => p.text).join('\n') : item.text
  // The words this row's editor wrote or was given back: the only ones it may let go, as the chat
  // in another window keeps its edit of the same message in the same place.
  const mine = useRef<string>(undefined)
  // 'restored': brought back with its words, as the row comes back. 'pressed': the pencil, from the message as it is.
  const [editing, setEditing] = useState<false | 'restored' | 'pressed'>(() => {
    mine.current = rewind?.edits.get(item.id, text)
    return mine.current !== undefined && 'restored'
  })
  const [doing, setDoing] = useState(false)
  const [failed, setFailed] = useState('')
  const codex = rewind?.vendor === 'codex'
  const point = codex ? item.codexTurnId : item.after
  const [{ files, all: allFiles, late }, setFiles] = useState<{ files: FileToRestore[]; all: boolean; late?: true }>({ files: [], all: true })
  const busy = !!rewind?.busy
  // A turn begun while the menu is open (a message sent, one from another session) closes it.
  useEffect(() => {
    if (busy && !doing) {
      setOpen(false)
      setFailed('')
    }
  }, [busy, doing])
  // A turn is over a moment before its last edits are read: a menu opened just then offers the code once they are.
  const noFiles = files.length === 0
  useEffect(() => {
    if (!open || !rewind || codex || !noFiles) return
    let watching = true
    const look = () => void rewind.filesToRestore(item.id).then((found) => {
      if (watching && found.files.length) setFiles({ ...found, late: true })
    })
    const stop = rewind.onNews(look)
    look()
    return () => { watching = false; stop() }
  }, [open, rewind, codex, noFiles, item.id])
  const copyable = !!item.text && !chatTerminal().remote
  const canReply = !!replyTo && !!text.trim()
  const bubble = (actions?: ReactNode) => (
    <>
      {props.children}
      {canReply || copyable || item.at !== undefined ? <div className="chat-user-actions">
        {item.at !== undefined && <SentTime at={item.at} />}
        {actions}
        {canReply && (
          <button type="button" className="chat-rewind-button chat-reply-button" disabled={replyLocked} title={t('Reply')} aria-label={t('Reply')} onClick={() => replyTo.start(text)}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 3 2 7l4 4M2 7h7a5 5 0 0 1 5 5v1" />
            </svg>
          </button>
        )}
        {copyable && <CopyTextButton label="Copy message" read={() => item.text} />}
      </div> : actions}
    </>
  )
  if (!rewind || point === undefined) return bubble()
  const close = () => {
    if (mine.current !== undefined) rewind.edits.delete(item.id, mine.current)
    mine.current = undefined
    setOpen(false)
    setEditing(false)
    setFailed('')
  }
  const openMenu = async () => {
    if (open) return setOpen(false)
    // Asked before it opens, so that what it offers does not change under the pointer.
    setDoing(true)
    setFiles(await rewind.filesToRestore(item.id))
    setDoing(false)
    setOpen(true)
  }
  /** Putting the code back takes the person's own later changes with it: they are asked first, with the files as they are now. */
  const sure = async (mode: 'both' | 'code') => {
    const { files: now, all } = await rewind.filesToRestore(item.id)
    const theirs = now.flatMap(({ path, others }) => (others ? [JSON.stringify(shortPath(path, folder)) + (others === 'some' ? '' : ` +${others.added} −${others.removed}`)] : []))
    return confirm([
      t(mode === 'both' ? 'Restore code and conversation?' : 'Restore code?'),
      ...(now.length ? [[t('These files go back to how they were before this message:'), someNames(now.map((file) => shortPath(file.path, folder)), 10, '\n')].join('\n')] : []),
      ...(all ? [] : [t('Other files may go back too.')]),
      ...(theirs.length ? [[t("Changes not made by Claude's edits, which will be lost:"), ...theirs.slice(0, 10), ...(theirs.length > 10 ? [t('and {count} more', { count: theirs.length - 10 })] : [])].join('\n')] : []),
      t('Changes you or other sessions made to them since then will be lost too. Files the agent created since then will be deleted.'),
      // Nothing of another machine's files is copied here (see main/filesBefore.ts).
      isHere(folder) ? t('What the files hold now is kept on this computer for {n} days, so you can undo this.', { n: FILES_KEPT_DAYS }) : t('This cannot be undone.'),
    ].join('\n\n'))
  }
  const go = async (mode: RewindMode, edit?: string) => {
    if (doing || busy) return
    setDoing(true)
    setFailed('')
    if (!codex && (mode === 'both' || mode === 'code') && !(await sure(mode))) return setDoing(false)
    const message = { text: edit ?? text, resend: edit !== undefined }
    const request: RewindRequest = codex && point !== null
      ? { vendor: 'codex', beforeTurn: point, ...message }
      : { vendor: 'claude', mode, after: point, messageId: item.id, ...message }
    void rewind.go(request).catch(() => t('The message could not be sent. Try again in a moment.')).then((why) => {
      setDoing(false)
      if (why) {
        setFailed(why)
        if (!editing) setOpen(true)
      } else close()
    })
  }
  const choice = (mode: RewindMode, label: string, first = false) => (
    <button type="button" role="menuitem" autoFocus={first} disabled={doing || busy} onClick={() => go(mode)}>
      {label}
    </button>
  )
  if (editing) {
    const draft = editing === 'restored' ? rewind.edits.get(item.id, text) : undefined
    return (
      <EditMessage text={draft ?? text} restored={editing === 'restored'} change={(value) => { mine.current = value; rewind.edits.set(item.id, text, value) }}
        images={item.images.length > 0} codex={codex} busy={busy} doing={doing} failed={failed}
        close={() => { close(); requestAnimationFrame(() => pencil.current?.focus({ preventScroll: true })) }}
        send={(value) => go('conversation', value)} />
    )
  }
  return bubble(
    <div className={`chat-rewind${open ? ' open' : ''}`}>
      {point !== null && (
        <button type="button" className="chat-rewind-button" disabled={busy || doing}
          title={busy ? t('Available when the chat is idle') : t('Fork from here')} aria-label={t('Fork from here')}
          onClick={() => go('fork')}>
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 8h2c4 0 4-5 8-5h2m-3-2 3 2-3 3M4 8c4 0 4 5 8 5h2m-3-3 3 3-3 2" />
          </svg>
        </button>
      )}
      <button
        type="button"
        className="chat-rewind-button"
        disabled={busy || doing}
        title={rewind.busy ? t('Available when the chat is idle') : t('Rewind to here')}
        aria-label={t('Rewind to here')}
        aria-expanded={open}
        onClick={() => void openMenu()}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 2v4h4M2 6a6 6 0 1 1 .6 5" />
        </svg>
      </button>
      {text.trim() && (
        <button ref={pencil} type="button" className="chat-rewind-button" disabled={busy || doing}
          title={busy ? t('Available when the chat is idle') : t('Edit message')} aria-label={t('Edit message')}
          onClick={() => { close(); setEditing('pressed') }}>
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m2 11 9-9a2.12 2.12 0 0 1 3 3l-9 9H2zM10 3l3 3" />
          </svg>
        </button>
      )}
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
          {/* Without this, going back past work done by a command alone would seem to undo it too. */}
          {!codex && files.length === 0 && <p className="chat-rewind-note">{t('Files stay as they are.')}</p>}
          {files.length > 0 && (
            <div className="chat-rewind-files">
              <p className="chat-rewind-note">{t('Putting the code back changes these files:')}</p>
              <ul>
                {files.map((f) => (
                  <li key={f.path} title={f.path}>
                    <span className="chat-rewind-file"><span className="chat-rewind-path">{f.path}</span> {f.added !== undefined && <LineCounts added={f.added} removed={f.removed ?? 0} />}</span>
                    {f.others && <span className="chat-rewind-others" title={t('Changed by you, another session or a command. These changes go too.')}>
                      {t('Changes not by Claude')}{f.others !== 'some' && <> <LineCounts {...f.others} /></>}
                    </span>}
                  </li>
                ))}
              </ul>
              {!allFiles && <p className="chat-rewind-note">{t('Other files may go back too.')}</p>}
              <p className="chat-rewind-note">{t('Files that only a command (Bash) or a subagent changed, and folders made, removed or moved, are not put back.')}</p>
            </div>
          )}
          {files.length > 0 && choice('both', t('Restore code and conversation'), !late)}
          {choice('conversation', t('Restore conversation'), files.length === 0)}
          {files.length > 0 && choice('code', t('Restore code'))}
          {!codex && point !== null && (
            <>
              <p className="chat-rewind-note">{t('Or continue in a new chat from before this message. Its text goes into the new chat\'s box, this chat is kept, and both use the same files.')}</p>
              {choice('fork', t('Fork from here'))}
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
    <time ref={ref} className="chat-sent-at" dateTime={when.toISOString()} title={when.toLocaleString(dateLocale())}>
      {agoText(props.at, now)}
    </time>
  )
}

/** Finds the session a message came from by its name: what opens it, or null when it is gone. */
export const NO_SENDER = (): null => null
export const SenderOpener = createContext<(name: string) => (() => void) | null>(NO_SENDER)

/** Where the conversation was cleared, with the way back to it until the next message begins a new one. */
export function ClearedLine() {
  const undo = useContext(UndoClear)
  const by = useContext(ClearedFor)
  return (
    <p className="chat-compaction">
      {by ? t('Conversation cleared to start on a message from “{name}”', { name: by.title }) : t('Context cleared')}
      {by && <button className="link-button chat-undo-clear" onClick={by.open}>{t('Open the previous conversation')}</button>}
      {undo && <button className="link-button chat-undo-clear" title={t('Go back to the conversation before /clear')} onClick={undo}>{t('Undo')}</button>}
    </p>
  )
}

/** A command's report, in Markdown. Of a long one its `start` is shown until it is opened. */
function ReportRow(props: { text: string; start: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="chat-command-output report">
      <MessageText text={open ? props.text : props.start} />
      {props.start !== props.text && (
        <button className="mini chat-plan-more" onClick={() => setOpen(!open)}>
          {open ? t('Show less') : t('Show more')}
        </button>
      )}
    </div>
  )
}

/** An answer to an item's question is shown as the reply it is, not in the words that tell the agent of it. */
function shownItem(item: ChatItem): ChatItem {
  if (item.kind !== 'user' || item.parts) return item
  const answered = parseItemAnswerMessage(item.text)
  return answered ? { ...item, text: withReply(answered.excerpt, answered.answer) } : item
}

/** What a message shows of what was sent: its pictures, then its words. */
function SentWords({ item }: { item: Extract<ChatItem, { kind: 'user' }> }) {
  // Paths of pictures are at the top of what was typed.
  const first = item.parts ? (item.parts[0]!.pasted ? '' : item.parts[0]!.text) : item.text
  const { pictures, words: typed } = usePicturesByPath(first)
  const words = wordsShown(typed, usePictureLines())
  return (
    <>
      <SentPictures images={item.images} byPath={pictures} />
      {item.parts
        ? item.parts.map((part, i) => {
          if (part.pasted) return <PastedText key={i} text={part.text} />
          const text = i === 0 ? words : part.text
          return text && <div key={i} className="chat-user-text" dir="auto">{text}</div>
        })
        : words && <div className="chat-user-text" dir="auto">{words}</div>}
    </>
  )
}

export function ChatMessage(props: { item: ChatItem }) {
  const item = shownItem(props.item)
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
      // The pictures given in the conversation go with a brief (see handoff.tsx).
      const handoff = parseHandoff(item.text)
      if (handoff) {
        return (
          <div className="chat-mail-row" data-chat-find-current={findCurrent ? '' : undefined}>
            <SessionMailCard mail={handoff} handoff />
            <SentPictures images={item.images} />
          </div>
        )
      }
      const ask = item.images.length === 0 ? parsePullRequestAsk(item.text) : null
      if (ask) {
        return (
          <div className="chat-mail-row" data-chat-find-current={findCurrent ? '' : undefined}>
            <PullRequestAskCard ask={ask} text={item.text} />
          </div>
        )
      }
      const wake = item.images.length === 0 ? parseBotWake(item.text) : null
      if (wake) {
        return (
          <div className="chat-mail-row" data-chat-find-current={findCurrent ? '' : undefined}>
            <BotWakeCard entries={wake} text={item.text} />
          </div>
        )
      }
      return (
        <div className={`chat-user${sentNow.has(item.id) ? ' sent-now' : ''}`} data-chat-find-current={findCurrent ? '' : undefined}>
          <SentMessage item={item}>
            {sentNow.has(item.id) && <span className="chat-sent-now-label">{t('Sent now')}</span>}
            <SentWords item={item} />
          </SentMessage>
        </div>
      )
    }
    case 'text':
      // An agent over ACP can answer with pictures, alone or beside its words.
      return <>
        {(item.text || !item.images?.length) && <MessageText text={item.text} quotable findCurrent={findCurrent} copy={!chatTerminal().remote && !!item.text} />}
        {item.images && <div className="chat-images chat-reply-images">{item.images.map((src, i) => <ChatImage key={i} src={src} name={t('Image {n}', { n: i + 1 })} />)}</div>}
      </>
    case 'thinking':
      return <ThinkingRow id={item.id} text={item.text} />
    case 'tool':
      return <ToolRow tool={item} />
    case 'notice':
      if (item.warning) return <p className="chat-notice chat-warning"><span aria-hidden="true">⚠ </span>{item.text}</p>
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
      return <p className="chat-notice">{t(item.text, item.from ? { name: item.from } : undefined)}</p>
    case 'command-output':
      // A report written in Markdown (what /context reports, with tables) is drawn as such.
      if (item.markdown) {
        return <ReportRow text={item.text} start={item.command === 'context' ? contextReportStart(item.text) : item.text} />
      }
      if (item.needsTerminal) return <p className="chat-notice">{t('/{command} works only in a terminal, not in a chat.', { command: item.command ?? '' })}</p>
      // Printed by a command such as /usage, in columns at times, so kept in a fixed-width face.
      return <pre className={`chat-command-output${item.isError ? ' error' : ''}`}>{item.isError ? standIn(item.text, t) : item.text}</pre>
  }
}
