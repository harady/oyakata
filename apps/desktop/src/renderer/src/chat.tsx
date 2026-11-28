// The chat view: a session's conversation shown as messages, with a message
// box. It is a second view of the same
// running agent as the terminal: messages are read from the vendor's own
// conversation file, and what is sent goes to the terminal (see core/chat.ts).

import { isValidElement, memo, useEffect, useLayoutEffect, useReducer, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  isImageFile,
  reduceChat,
  unshownMessages,
  vendorById,
  type ApprovalRequest,
  type ChatAttachment,
  type ChatEntry,
  type ChatItem,
  type ChatTool,
  type SentMessage,
  type Session,
  type SessionStatus,
} from '@oyakata/core'
import * as approvals from './approvals'
import * as terminals from './terminalPool'
import { t } from './i18n'

type ChatAction = { kind: 'entries'; entries: ChatEntry[]; reset: boolean }

function chatReducer(items: ChatItem[], action: ChatAction): ChatItem[] {
  return reduceChat(action.reset ? [] : items, action.entries)
}

/** Follows the session's conversation file while the chat is shown. */
function useConversation(session: Session): { items: ChatItem[]; loaded: boolean } {
  const [items, dispatch] = useReducer(chatReducer, [])
  const [loaded, setLoaded] = useState(false)
  const vendorSessionId = session.vendorSessionId
  useEffect(() => {
    dispatch({ kind: 'entries', entries: [], reset: true })
    setLoaded(false)
    // A new session has no conversation until its first message; its ID comes with that.
    if (!vendorSessionId) {
      setLoaded(true)
      return
    }
    const off = window.oyakata.onChatEntries((id, entries, reset) => {
      if (id !== session.id) return
      dispatch({ kind: 'entries', entries, reset })
      setLoaded(true)
    })
    void window.oyakata.watchChat(session.id, session.vendor, vendorSessionId)
    return () => {
      off()
      window.oyakata.unwatchChat(session.id)
    }
  }, [session.id, session.vendor, vendorSessionId])
  return { items, loaded }
}

const SAFE_IMAGE = /^(https?:|data:image\/(png|jpeg|gif|webp);base64,)/

/** Code copied from the chat, with the line endings the platform's editors expect. */
function clipboardCode(code: string): string {
  return navigator.userAgent.includes('Windows') ? code.replace(/\r?\n/g, '\r\n') : code
}

function CopyIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 5.5V3.5A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5h2" />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 8.5l3 3 7-7" />
    </svg>
  )
}

/** Copies a code block's contents, and says Copied for a moment. */
function CopyCodeButton(props: { code: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = () => {
    window.oyakata.copyText(clipboardCode(props.code))
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 1500)
  }
  const label = copied ? t('Copied') : t('Copy code')
  return (
    <button type="button" className={`code-copy${copied ? ' copied' : ''}`} onClick={copy} aria-label={label} title={label}>
      {copied ? <CheckIcon /> : <CopyIcon />}
    </button>
  )
}

/** A fenced code block: its language and a copy button above it, or the button on hover without a language. */
function CodeBlock(props: { children?: ReactNode }) {
  const code = isValidElement<{ className?: string; children?: ReactNode }>(props.children) ? props.children : null
  const text = typeof code?.props.children === 'string' ? code.props.children.replace(/\n$/, '') : ''
  const language = /language-([\w+#.-]+)/.exec(code?.props.className ?? '')?.[1]
  return (
    <div className={`code-block${language ? '' : ' bare'}`}>
      {language ? (
        <div className="code-head">
          <span className="code-lang">{language}</span>
          {text && <CopyCodeButton code={text} />}
        </div>
      ) : (
        text && (
          <div className="code-float">
            <CopyCodeButton code={text} />
          </div>
        )
      )}
      <pre>{props.children}</pre>
    </div>
  )
}

const MARKDOWN: Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
  img: ({ src, alt }) => (typeof src === 'string' && SAFE_IMAGE.test(src) ? <img src={src} alt={alt ?? ''} /> : null),
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  ),
}

/** Markdown with tables. Raw HTML in a message is shown as text, never run. */
const MessageText = memo(function MessageText(props: { text: string }) {
  return (
    <div className="md">
      <Markdown remarkPlugins={[remarkGfm]} components={MARKDOWN}>
        {props.text}
      </Markdown>
    </div>
  )
})

function ToolRow(props: { tool: ChatTool }) {
  const { tool } = props
  const state = tool.result === undefined ? 'running' : tool.isError ? 'error' : 'done'
  const icon = state === 'running' ? '◐' : state === 'error' ? '✕' : '✓'
  return (
    <details className={`chat-tool ${state}`}>
      <summary>
        <span className="tool-icon" aria-label={state === 'running' ? t('Running') : state === 'error' ? t('Failed') : t('Done')}>
          {icon}
        </span>
        <span className="tool-name">{tool.name}</span>
        <span className="tool-summary">{tool.summary}</span>
      </summary>
      {tool.result !== undefined && <pre className="tool-result">{tool.result || t('(no output)')}</pre>}
    </details>
  )
}

function ChatMessage(props: { item: ChatItem }) {
  const { item } = props
  switch (item.kind) {
    case 'user':
      return (
        <div className="chat-user">
          {item.images.length > 0 && (
            <div className="chat-images">
              {item.images.map((src, i) => (
                <img key={i} src={src} alt={t('Pasted image {n}', { n: i + 1 })} />
              ))}
            </div>
          )}
          {item.text && <div className="chat-user-text">{item.text}</div>}
        </div>
      )
    case 'text':
      return <MessageText text={item.text} />
    case 'tool':
      return <ToolRow tool={item} />
    case 'notice':
      return <p className="chat-notice">— {t(item.text)} —</p>
  }
}

const RUNNING: readonly SessionStatus[] = ['running', 'working', 'needs-approval', 'waiting', 'quiet']
/** How long a sent message may stay unshown once the agent is no longer busy. */
const SENT_SETTLE_MS = 5000

export function ChatView(props: { session: Session; status: SessionStatus; onShowTerminal: () => void }) {
  const { session, status } = props
  const { items, loaded } = useConversation(session)
  const listRef = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const label = vendorById(session.vendor).label

  // Messages sent from the box that the conversation does not show yet.
  const [sent, setSent] = useState<SentMessage[]>([])
  const nextSent = useRef(1)
  const onSent = (text: string, files: number) => {
    const before = items.filter((i) => i.kind === 'user').map((i) => i.id)
    stick.current = true
    setSent((list) => [...list, { id: nextSent.current++, text, files, before }])
  }
  const waiting = unshownMessages(sent, items)
  useEffect(() => {
    if (waiting.length !== sent.length) setSent(waiting)
  }, [waiting, sent])
  // A message the agent will not take in (it was cleared, or the agent stopped) is not held
  // forever: once the agent is no longer busy for a few seconds, the waiting cards go.
  const busy = status === 'working' || status === 'needs-approval'
  useEffect(() => {
    if (busy || !sent.length) return
    const timer = setTimeout(() => setSent([]), SENT_SETTLE_MS)
    return () => clearTimeout(timer)
  }, [busy, sent.length])
  useEffect(() => setSent([]), [session.id])

  // Files and images waiting in the message box, added by dropping them anywhere on the chat
  // or pasting them into the box.
  const [attachments, setAttachments] = useState<PendingAttachment[]>([])
  const [dropping, setDropping] = useState(false)
  const addFiles = (files: readonly File[]) => {
    void Promise.all(files.map(pendingAttachment)).then((list) => {
      const added = list.filter((a): a is PendingAttachment => a !== null)
      if (added.length) setAttachments((now) => [...now, ...added.filter((a) => !now.some((n) => n.path === a.path))])
    })
  }
  useEffect(() => setAttachments([]), [session.id])

  // Keep the newest message in view, unless the user has scrolled up to read.
  useLayoutEffect(() => {
    const el = listRef.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [items])

  const hasFiles = (e: DragEvent<HTMLElement>) => e.dataTransfer.types.includes('Files')
  return (
    <div
      className={`chat${dropping ? ' dropping' : ''}`}
      onDragOver={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setDropping(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false)
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        setDropping(false)
        addFiles(Array.from(e.dataTransfer.files))
      }}
    >
      <div
        className="chat-list"
        ref={listRef}
        role="log"
        aria-label={t('Conversation with {agent}', { agent: label })}
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
        }}
      >
        {items.length === 0 ? (
          <p className="chat-empty">{loaded ? t('No messages yet. Write to {agent} below.', { agent: label }) : t('Loading the conversation…')}</p>
        ) : (
          items.map((item) => <ChatMessage key={`${item.kind}:${item.id}`} item={item} />)
        )}
      </div>
      {dropping && (
        <div className="chat-drop" aria-hidden="true">
          {t('Drop to attach')}
        </div>
      )}
      <Composer
        session={session}
        status={status}
        sent={waiting}
        onSent={onSent}
        attachments={attachments}
        onAddFiles={addFiles}
        onRemoveAttachment={(id) => setAttachments((now) => now.filter((a) => a.id !== id))}
        onClearAttachments={() => setAttachments([])}
        onShowTerminal={props.onShowTerminal}
      />
    </div>
  )
}

/** A file in the message box: where it is, and a small picture of it when it is an image. */
interface PendingAttachment extends ChatAttachment {
  id: number
  name: string
  preview?: string
}

let nextAttachmentId = 1
/** Images larger than this are attached without a picture in the box. */
const PREVIEW_MAX_BYTES = 8 * 1024 * 1024
const PASTED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

function readDataUrl(file: File): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined)
    reader.onerror = () => resolve(undefined)
    reader.readAsDataURL(file)
  })
}

/**
 * A dropped or pasted file, ready to send. A file on disk is sent by its path;
 * a pasted image with no file (a screenshot on the clipboard) is saved first.
 * Null for something that is neither (a pasted folder that could not be read).
 */
async function pendingAttachment(file: File): Promise<PendingAttachment | null> {
  const image = PASTED_IMAGE_TYPES.has(file.type) || isImageFile(file.name)
  let path = window.oyakata.pathForFile(file)
  if (!path) {
    if (!PASTED_IMAGE_TYPES.has(file.type)) return null
    path = (await window.oyakata.saveAttachment(new Uint8Array(await file.arrayBuffer()), file.type)) ?? ''
    if (!path) return null
  }
  const preview = image && file.size <= PREVIEW_MAX_BYTES ? await readDataUrl(file) : undefined
  const name = file.name || path.split(/[\\/]/).pop() || path
  return { id: nextAttachmentId++, path, image, name, preview }
}

/** The message box. Enter sends, Shift+Enter starts a new line. */
function Composer(props: {
  session: Session
  status: SessionStatus
  sent: readonly SentMessage[]
  onSent: (text: string, files: number) => void
  attachments: readonly PendingAttachment[]
  onAddFiles: (files: readonly File[]) => void
  onRemoveAttachment: (id: number) => void
  onClearAttachments: () => void
  onShowTerminal: () => void
}) {
  const { session, status } = props
  const [text, setText] = useState('')
  const [failed, setFailed] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const running = RUNNING.includes(status)
  const label = vendorById(session.vendor).label
  const approval = approvals.useApproval(session.id)

  const attachments = props.attachments
  const canSend = Boolean(text.trim()) || attachments.length > 0
  const send = () => {
    if (!canSend) return
    if (terminals.sendMessage(session.id, text, session.vendor, attachments)) {
      props.onSent(text.trim(), attachments.length)
      setText('')
      props.onClearAttachments()
      setFailed(false)
    } else setFailed(true)
  }
  // A screenshot or a copied file pasted into the box is attached, not pasted as text.
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.files)
    if (!files.length) return
    e.preventDefault()
    props.onAddFiles(files)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter while composing Japanese (or any IME) confirms the conversion; it must not send.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      send()
    }
  }

  return (
    <div className="composer">
      {approval && !approval.answerInTerminal ? (
        <ApprovalCard request={approval} label={label} onShowTerminal={props.onShowTerminal} />
      ) : (
        status === 'needs-approval' && (
          <div className="composer-note ask" role="status">
            <span>! {t('{agent} is asking for your approval. Answer it in the terminal.', { agent: label })}</span>
            <button className="mini" onClick={props.onShowTerminal}>
              {t('Show terminal')}
            </button>
          </div>
        )
      )}
      {status === 'working' && !approval && (
        <div className="composer-note work" role="status">
          <span>◐ {t('Working…')}</span>
          <button className="mini" title={t('Press Esc in the agent: stops the current turn')} onClick={() => terminals.sendEscape(session.id)}>
            {t('Stop')}
          </button>
        </div>
      )}
      {!running && status !== 'not-started' && (
        <div className="composer-note" role="status">
          ■ {t('{agent} is not running. Restart it from the pane header.', { agent: label })}
        </div>
      )}
      {failed && running && <div className="composer-note ask">{t('The message could not be sent. Try again in a moment.')}</div>}
      {props.sent.length > 0 && (
        <ul className="chat-sent" aria-label={t('Sent messages')}>
          {props.sent.map((m) => (
            <li key={m.id} className="chat-sent-card">
              <span className="chat-sent-state">{status === 'working' || status === 'needs-approval' ? t('Queued') : t('Sending…')}</span>
              <span className="chat-sent-text">{[m.files ? t('{count} attached', { count: m.files }) : '', m.text].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="composer-box">
        {attachments.length > 0 && (
          <ul className="composer-attachments" aria-label={t('Attached files')}>
            {attachments.map((a) => (
              <li key={a.id} className={a.preview ? 'attachment thumb' : 'attachment pill'} title={a.path}>
                {a.preview ? <img src={a.preview} alt={a.name} /> : <span className="attachment-name">{a.name}</span>}
                <button
                  type="button"
                  className="attachment-remove"
                  aria-label={t('Remove {name}', { name: a.name })}
                  onClick={() => props.onRemoveAttachment(a.id)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        <textarea
          ref={ref}
          rows={1}
          value={text}
          placeholder={running ? t('Message {agent}…', { agent: label }) : t('{agent} is not running', { agent: label })}
          disabled={!running}
          aria-label={t('Message {agent}', { agent: label })}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <button className="primary send" disabled={!running || !canSend} onClick={send} aria-label={t('Send')}>
          ↑
        </button>
      </div>
    </div>
  )
}

/**
 * A permission prompt, answered from the chat.
 * The same prompt is in the terminal; whichever is answered first counts.
 */
function ApprovalCard(props: { request: ApprovalRequest; label: string; onShowTerminal: () => void }) {
  const { request, label } = props
  const [busy, setBusy] = useState(false)
  const reply = (a: Parameters<typeof approvals.answer>[1]) => {
    setBusy(true)
    void approvals.answer(request, a).finally(() => setBusy(false))
  }
  const oneLine = request.detail === request.summary
  // The bold tool name sits inside the sentence, so the translated sentence is split at it.
  const [wantsBefore, wantsAfter] = t('{agent} wants to use {tool}', { agent: label, tool: '{tool}' }).split('{tool}')
  return (
    <div className="approval" role="alertdialog" aria-label={t('{agent} asks to use {tool}', { agent: label, tool: request.toolName })}>
      <div className="approval-head">
        <span className="approval-mark" aria-hidden>
          !
        </span>
        <span>
          {wantsBefore}
          <b>{request.toolName}</b>
          {wantsAfter}
          {request.summary && !oneLine && <span className="approval-summary"> — {request.summary}</span>}
        </span>
      </div>
      {request.detail && <pre className="approval-detail">{request.detail}</pre>}
      <div className="approval-actions">
        <button className="primary" disabled={busy} onClick={() => reply({ behavior: 'allow' })}>
          {t('Yes')}
        </button>
        {request.suggestions.map((s, i) => (
          <button key={i} className="mini" disabled={busy} onClick={() => reply({ behavior: 'allow', suggestion: i })}>
            {t(s.label)}
          </button>
        ))}
        <button className="mini" disabled={busy} onClick={() => reply({ behavior: 'deny' })}>
          {t('No')}
        </button>
        <button className="link approval-terminal" onClick={props.onShowTerminal}>
          {t('Show terminal')}
        </button>
      </div>
    </div>
  )
}
