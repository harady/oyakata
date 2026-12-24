// Past conversations on the phone, over the New session page: found by a word, read in place and gone
// on with, as in the History tab of the computer. What it is told is held while the page is open, and
// nothing of it is kept in the phone's browser.

import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react'
import { HISTORY_TEXT_FROM, HISTORY_WORD_MAX, PHONE_HISTORY_FIRST, PHONE_HISTORY_MAX, PHONE_HISTORY_STEP, vendorById, type MobileHistory, type MobilePastConversation, type MobilePastDetails } from '@oyakata/core'
import { BODY_SEARCH_SECONDS } from '../../../shared/api'
import { AgentMark } from '../agentMark'
import { t } from '../i18n'
import { agoText } from '../usage'
import { pastConversationsOf, pastDetailsOf, resumePast } from './bridge'

/** How long typing rests before it is looked for. */
const TYPING_MS = 400

const keyOf = (c: MobilePastConversation) => `${c.vendor}:${c.id}`

export function PhoneHistory(props: { connected: boolean; link: React.ReactNode; onBack: () => void; onOpen: (sessionId: string) => void }) {
  const { connected } = props
  const [query, setQuery] = useState('')
  const [word, setWord] = useState('')
  const [extra, setExtra] = useState(0)
  // What was last answered, and for which word; `whole`: with the text of the conversations looked in.
  const [answer, setAnswer] = useState<(MobileHistory & { word: string; whole: boolean }) | null>(null)
  const [failed, setFailed] = useState(false)
  const [again, setAgain] = useState(0)
  const [open, setOpen] = useState<string | null>(null)
  const [tasksOpen, setTasksOpen] = useState(false)
  const [taskOpen, setTaskOpen] = useState<string | null>(null)
  const typed = query.trim()
  useEffect(() => {
    const timer = setTimeout(() => { setWord(typed); setExtra(0) }, TYPING_MS)
    return () => clearTimeout(timer)
  }, [typed])
  const limit = Math.min(PHONE_HISTORY_MAX, (word ? PHONE_HISTORY_STEP : PHONE_HISTORY_FIRST) + extra)
  const inText = word.length >= HISTORY_TEXT_FROM
  // The agents that keep their own list are asked once, after the first answer.
  const agentsAsked = useRef(false)
  const answeredFor = useRef<string | null>(null)
  useEffect(() => {
    if (!connected) return
    const abort = new AbortController()
    const { signal } = abort
    const ask = async (more: { text?: true; agents?: true }): Promise<boolean> => {
      const found = await pastConversationsOf({ word, limit, ...more }, signal)
      if (signal.aborted) return false
      if (found) {
        answeredFor.current = word
        setAnswer({ ...found, word, whole: !inText || !!more.text })
      }
      return !!found
    }
    void (async () => {
      setFailed(false)
      // The titles first, for an answer at once; more rows of the same search replace those there are.
      let ok = inText && answeredFor.current === word ? true : await ask({})
      if (ok && inText) ok = await ask({ text: true })
      if (signal.aborted) return
      setFailed(!ok)
      if (ok && !word && !agentsAsked.current) {
        agentsAsked.current = await ask({ agents: true })
      }
    })()
    return () => abort.abort()
  }, [word, limit, inText, connected, again])

  const current = answer?.word === typed ? answer : null
  const reading = !current || !current.whole
  const rows = answer?.rows ?? []
  const grouped = !answer?.word
  const people = grouped ? rows.filter((c) => !c.task) : rows
  const tasks = useMemo(() => {
    const byName = new Map<string, MobilePastConversation[]>()
    if (grouped) for (const c of rows) if (c.task) byName.set(c.task, [...(byName.get(c.task) ?? []), c])
    return [...byName].map(([name, runs]) => ({ name, runs, last: Math.max(...runs.map((r) => r.at)) })).sort((a, b) => b.last - a.last)
  }, [answer])
  // Nothing found is only said once everything was looked in and the computer said so.
  const note = failed || !connected ? null
    : reading ? (typed.length >= HISTORY_TEXT_FROM ? t('Searching the text of conversations…') : t('Reading past conversations…'))
    : current.stopped?.why === 'time' ? t('Stopped searching the text after {seconds} seconds: older conversations may have it too.', { seconds: BODY_SEARCH_SECONDS })
    : current.stopped?.why === 'matches' ? t('Many conversations have it in their text: showing the first {count} found.', { count: current.stopped.found })
    : current.stopped ? t('The search of the text stopped before the end: other conversations may have it too.')
    : rows.length ? null : typed ? t('No conversations found.') : t('No past conversations here.')
  const now = Date.now()
  const row = (c: MobilePastConversation) => (
    <PastRow key={keyOf(c)} c={c} when={agoText(c.at, now)} open={open === keyOf(c)} connected={connected} onToggle={() => setOpen((k) => (k === keyOf(c) ? null : keyOf(c)))} onOpen={props.onOpen} />
  )
  const fold = (name: string, isOpen: boolean, said: string, toggle: () => void, detail?: string) => (
    <button type="button" className="phone-session" aria-expanded={isOpen} onClick={toggle}>
      <span className="phone-past-fold" aria-hidden>{isOpen ? '▾' : '▸'}</span>
      <span className="ps-text"><span className="ps-title">{name}</span>{detail && <span className="ps-detail">{detail}</span>}</span>
      <span className="ps-detail">{said}</span>
    </button>
  )
  return (
    <div className="phone phone-past">
      <header className="phone-head">
        <button className="phone-back" onClick={props.onBack} aria-label={t('Back')}>‹</button>
        <span className="phone-chat-title">{t('History')}</span>
        {props.link}
      </header>
      <div className="phone-past-search">
        <input type="search" value={query} maxLength={HISTORY_WORD_MAX} placeholder={t('Search conversations')} aria-label={t('Search conversations')} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => setQuery(e.currentTarget.value)} />
      </div>
      {note && <p className="phone-past-note" role="status">{note}</p>}
      {(failed || !connected) && (
        <div className="phone-past-note" role="status">
          {connected ? t('Past conversations could not be read from the computer.') : t('Not connected to the computer. The search goes on once it is back.')}
          {connected && <button type="button" className="phone-new" onClick={() => setAgain((n) => n + 1)}>{t('Try again')}</button>}
        </div>
      )}
      <ul className="phone-sessions" aria-label={t('Past conversations')} aria-busy={reading && connected && !failed}>
        {tasks.length > 0 && (
          <li>
            {fold(t('Scheduled tasks'), tasksOpen, String(tasks.length), () => setTasksOpen((v) => !v))}
            {tasksOpen && (
              <ul className="phone-sessions phone-past-tasks">
                {tasks.map((task) => (
                  <li key={task.name}>
                    {fold(task.name, taskOpen === task.name, agoText(task.last, now), () => setTaskOpen((n) => (n === task.name ? null : task.name)), t('{n} runs', { n: task.runs.length }))}
                    {taskOpen === task.name && <ul className="phone-sessions">{task.runs.map(row)}</ul>}
                  </li>
                ))}
              </ul>
            )}
          </li>
        )}
        {people.map(row)}
      </ul>
      {current?.more && !reading && limit < PHONE_HISTORY_MAX && (
        <button type="button" className="phone-past-more" disabled={!connected} onClick={() => setExtra((n) => n + PHONE_HISTORY_STEP)}>{t('Show more')}</button>
      )}
    </div>
  )
}

function PastRow(props: { c: MobilePastConversation; when: string; open: boolean; connected: boolean; onToggle: () => void; onOpen: (sessionId: string) => void }) {
  const { c } = props
  return (
    <li className={props.open ? 'phone-past-open' : undefined} style={c.depth ? ({ '--depth': c.depth } as CSSProperties) : undefined}>
      <button type="button" className="phone-session" data-vendor={c.vendor} aria-expanded={props.open} onClick={props.onToggle}>
        <AgentMark vendor={c.vendor} size={18} />
        <span className="ps-text">
          <span className="ps-title">{c.title}</span>
          <span className="ps-detail">
            {[c.machine, c.folder, c.branch].filter(Boolean).join(' · ')}
            {c.open && <span className="history-in-app">{t('In the app')}</span>}
          </span>
          {c.snippet && <span className="ps-detail">{c.snippet}</span>}
        </span>
        <span className="ps-detail">{props.when}</span>
      </button>
      {props.open && <PastDetails c={c} connected={props.connected} onOpen={props.onOpen} />}
    </li>
  )
}

/** What a conversation is about, read as its row is opened, and the way on with it. */
function PastDetails({ c, connected, onOpen }: { c: MobilePastConversation; connected: boolean; onOpen: (sessionId: string) => void }) {
  // null: it is in the list no more; undefined: not answered yet.
  const [details, setDetails] = useState<MobilePastDetails | null>()
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pressed = useRef(false)
  // Left before the computer answered: the person went elsewhere, and is not taken from there.
  const left = useRef(false)
  useEffect(() => { left.current = false; return () => { left.current = true } }, [])
  useEffect(() => {
    if (!connected || details !== undefined) return
    const abort = new AbortController()
    setFailed(false)
    void pastDetailsOf(c.vendor, c.id, abort.signal).then((found) => {
      if (abort.signal.aborted) return
      setDetails(found)
      setFailed(found === undefined)
    })
    return () => abort.abort()
  }, [c.vendor, c.id, connected])
  const agent = vendorById(c.vendor).label
  const resume = async () => {
    if (pressed.current) return
    pressed.current = true
    setBusy(true)
    setError('')
    const done = await resumePast(c.vendor, c.id)
    if (left.current) return
    pressed.current = false
    setBusy(false)
    if (done.ok) onOpen(done.sessionId)
    else setError(done.error ? t(done.error, { machine: done.machine ?? '' }) : t('The computer did not answer. Press the button again.'))
  }
  const read = details?.read
  const note = failed ? t('The conversation could not be read.')
    : details === undefined ? t('Reading…')
    : details === null ? t('This conversation is not there any more.')
    : details.kept === 'machine' ? t('This conversation is on {machine}. Resume it to connect and read it.', { machine: c.machine ?? '' })
    : details.kept === 'agent' ? (details.not ? null : t('{agent} keeps this conversation. Resume it to read it.', { agent }))
    : read ? null : t('The conversation could not be read.')
  const why = error || (details?.not ? t(details.not) : '')
  return (
    <div className="history-details">
      {details && <p className="history-folder">{details.folder}</p>}
      {note && <p className="history-note" role="status">{note}</p>}
      {read && (
        <>
          {(read.model || read.messageCount !== undefined) && (
            <p className="history-note">{[read.model && t('Model: {model}', { model: read.model }), read.messageCount !== undefined && t('{n} text messages', { n: read.messageCount })].filter(Boolean).join(' · ')}</p>
          )}
          {read.firstPrompt && <section><h4>{t('First prompt')}</h4><p className="history-text">{read.firstPrompt}</p></section>}
          {read.turns.length > 0 && (
            <section>
              <h4>{t('Latest')}</h4>
              {read.turns.map((turn, i) => <p key={i} className={`history-turn ${turn.who}`}><b>{turn.who === 'user' ? t('You') : agent}</b>{turn.text}</p>)}
            </section>
          )}
        </>
      )}
      {why && <p className="phone-past-why" role="alert">{why}</p>}
      {details !== null && (
        <div className="history-actions">
          <button type="button" className="primary" disabled={!connected || busy || !!details?.not} onClick={() => void resume()}>{c.open ? t('Show') : t('Resume')}</button>
        </div>
      )}
    </div>
  )
}
