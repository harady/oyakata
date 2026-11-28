// The chat view: a session's conversation shown as messages, with a message
// box, like the Claude desktop app's Code tab. It is a second view of the same
// running agent as the terminal: messages are read from the vendor's own
// conversation file, and what is sent goes to the terminal (see core/chat.ts).

import { memo, useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  reduceChat,
  vendorById,
  type ApprovalRequest,
  type ChatEntry,
  type ChatItem,
  type ChatTool,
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

const MARKDOWN: Components = {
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

/** Markdown with tables, as the vendor apps show it. Raw HTML in a message is shown as text, never run. */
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

export function ChatView(props: { session: Session; status: SessionStatus; onShowTerminal: () => void }) {
  const { session, status } = props
  const { items, loaded } = useConversation(session)
  const listRef = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const label = vendorById(session.vendor).label

  // Keep the newest message in view, unless the user has scrolled up to read.
  useLayoutEffect(() => {
    const el = listRef.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [items])

  return (
    <div className="chat">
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
      <Composer session={session} status={status} onShowTerminal={props.onShowTerminal} />
    </div>
  )
}

/** The message box. Enter sends, Shift+Enter starts a new line, as in the vendor apps. */
function Composer(props: { session: Session; status: SessionStatus; onShowTerminal: () => void }) {
  const { session, status } = props
  const [text, setText] = useState('')
  const [failed, setFailed] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const running = RUNNING.includes(status)
  const label = vendorById(session.vendor).label
  const approval = approvals.useApproval(session.id)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }, [text])

  const send = () => {
    if (!text.trim()) return
    if (terminals.sendMessage(session.id, text)) {
      setText('')
      setFailed(false)
    } else setFailed(true)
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
      <div className="composer-box">
        <textarea
          ref={ref}
          rows={1}
          value={text}
          placeholder={running ? t('Message {agent}…', { agent: label }) : t('{agent} is not running', { agent: label })}
          disabled={!running}
          aria-label={t('Message {agent}', { agent: label })}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <button className="primary send" disabled={!running || !text.trim()} onClick={send} aria-label={t('Send')}>
          ↑
        </button>
      </div>
    </div>
  )
}

/**
 * A permission prompt, answered from the chat as in the Claude desktop app.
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
