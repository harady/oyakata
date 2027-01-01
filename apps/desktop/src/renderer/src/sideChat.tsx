// A session's side chat: what was asked beside its conversation, and the box to go on asking. It is a tab
// of the sidebar at the right, or in a window with no room for that, a frame over the message box.

import { useEffect, useLayoutEffect, useRef } from 'react'
import { formatChatQuote, parsePlace, type Session } from '@oyakata/core'
import { ApiKeyNote } from './apiKeyNote'
import { CopyTextButton, MessageText } from './chatMarkdown'
import { useHalfPane } from './halfPane'
import { t, tAt } from './i18n'
import { useSendWithModifierEnter } from './sendKeyChoice'
import { firstLine, putInMessageBox, sideQuestionText, sideTextMax, type SideAsked } from './sideQuestion'
import { askTyped, startSideChatAnew, stopSideChat, typeInSideChat, useSideChat, type SideProblem } from './sideChats'

function Asked({ quote, text }: SideAsked) {
  return (
    <div className="side-asked">
      {quote && <p className="side-asked-quote" title={quote} dir="auto">{firstLine(quote)}</p>}
      <p dir="auto">{text}</p>
    </div>
  )
}

function problemWords(problem: SideProblem, session: Session): string {
  if (problem === 'not-ready') return t(session.vendor === 'claude' ? 'Wait for Claude Code to save the conversation, then ask again.' : 'Wait for Codex to save the conversation, then ask again.')
  if (problem === 'too-long') return t('A side question can have up to 8,000 characters, with its quote. Shorten it, then ask again.')
  if (problem === 'untrusted') return t('This folder is not trusted yet. Start a chat in it and trust it first.')
  if (problem === 'apart') return t('Not connected to {machine}. Open or restart a session there to connect.', { machine: parsePlace(session.cwd)?.machine?.name ?? '' })
  return t(problem === 'stopped' ? 'The side chat stopped.' : 'Could not answer in side chat.')
}

/** `onClose`: Escape, and the button of the frame; `frame`: it is over the message box. */
export function SideChat({ session, frame, onClose }: { session: Session; frame?: boolean; onClose: () => void }) {
  const chat = useSideChat(session)
  const box = useRef<HTMLTextAreaElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const modifierSends = useSendWithModifierEnter()
  useHalfPane(box)
  const opened = chat?.opened
  useEffect(() => box.current?.focus(), [opened, session.id])
  const { exchanges = [], asking, problem, text = '', quoted = '' } = chat ?? {}
  // What was last asked or answered is in view, from its question on; why nothing was asked, under them, when it is said.
  useLayoutEffect(() => {
    const el = list.current
    const last = el?.querySelector<HTMLElement>(':scope > .side-exchange:last-of-type')
    if (el && problem) el.scrollTop = el.scrollHeight
    else if (el && last) el.scrollTop = last.offsetTop - el.offsetTop
  }, [exchanges.length, !!asking, problem, session.id])
  if (!chat) return null
  const type = (typed: { text?: string; quoted?: string }) => {
    typeInSideChat(session.id, typed)
    box.current?.focus()
  }
  return (
    <section className={frame ? 'side-question side-frame' : 'side-question'} aria-label={t('Side chat')} onKeyDown={(event) => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }}>
      <header>
        <strong title={session.title}>{frame ? t('Side chat') : session.title}</strong>
        {exchanges.length > 0 && (
          <button type="button" className="mini" title={t('Starts from the conversation as it is now')} onClick={() => startSideChatAnew(session)}>＋ {tAt('Side chat', 'Start over')}</button>
        )}
        {frame && <button type="button" className="mini" aria-label={t('Close side chat')} title={t('Close side chat')} onClick={onClose}>×</button>}
      </header>
      <div className="side-answer" ref={list}>
        {exchanges.map((e, i) => (
          <div className="side-exchange" key={i}>
            <Asked quote={e.quote} text={e.text} />
            {e.failed !== undefined ? <p role="alert">{problemWords(e.failed, session)}</p> : (
              <>
                <MessageText text={e.answer} />
                <div className="side-actions">
                  <CopyTextButton label="Copy answer" read={() => e.answer} />
                  <button
                    type="button"
                    className="mini"
                    title={t('Put the question and its answer in the message box, to read over and send')}
                    onClick={() => {
                      putInMessageBox(session.id, formatChatQuote(`${sideQuestionText(e)}\n\n${e.answer}`))
                      if (frame) onClose()
                    }}
                  >
                    {t('Put in the message box')}
                  </button>
                </div>
              </>
            )}
          </div>
        ))}
        {asking && (
          <div className="side-exchange">
            <Asked quote={asking.quote} text={asking.text} />
            <p role="status">{t('Answering in side chat…')}</p>
          </div>
        )}
        {!exchanges.length && !asking && !problem && <p className="side-none">{t('Ask about this conversation while its agent works. Nothing asked here enters it, and no file is changed.')}</p>}
        {problem && <p role="alert">{problemWords(problem, session)}</p>}
      </div>
      <ApiKeyNote text={text} onChange={(text) => type({ text })} />
      <form className="side-box" onSubmit={(event) => { event.preventDefault(); askTyped(session) }}>
        {quoted && (
          <div className="composer-note composer-reply" role="group" aria-label={t('Quoted text')}>
            <span className="composer-reply-words" title={quoted}>
              <b>{t('Quoted text')}</b> <span dir="auto">{firstLine(quoted)}</span>
            </span>
            <button type="button" aria-label={t('Remove quote')} title={t('Remove quote')} onClick={() => type({ quoted: '' })}>×</button>
          </div>
        )}
        <textarea
          ref={box}
          dir="auto"
          aria-label={t('Ask a side question')}
          placeholder={exchanges.length ? t('Ask a follow-up') : t('Ask a side question')}
          rows={1}
          maxLength={sideTextMax(quoted)}
          value={text}
          onChange={(event) => typeInSideChat(session.id, { text: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
            if (modifierSends && !(event.ctrlKey || event.metaKey)) return
            event.preventDefault()
            askTyped(session)
          }}
        />
        {asking && !text.trim()
          ? <button type="button" className="primary send" aria-label={t('Stop side chat')} title={t('Stop side chat')} onClick={() => stopSideChat(session.id)}>■</button>
          : <button type="submit" className="primary send" aria-label={t('Ask')} title={t('Ask')} disabled={!!asking || !text.trim()}>↑</button>}
      </form>
    </section>
  )
}
