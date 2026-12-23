// The items' page, a tab like the scheduled tasks' page: every item in groups by state (the ones
// that need the person first), filtered by the bot that owns them. An item opens to its goal, its
// question (answered there, with the same part as in Your turn), its answer, its links and its log.
// Beside them, the open pull requests of every repository (see itemsPullRequests.tsx).

import { useEffect, useState } from 'react'
import { isClosed, ITEM_LIMITS, sortItems, type Bot, type Item, type ItemOwner, type Session } from '@oyakata/core'
import { t } from './i18n'
import { useItems } from './items'
import { ItemAnswer } from './itemAnswer'
import { PullRequestGroups, useOverview, type PullRequestsPageProps } from './itemsPullRequests'
import { answerOnComputer } from './yourTurn'

type Group = { key: string; label: string; open: boolean; has: (item: Item) => boolean }

/** The groups, in order; all but the last two open at first. A bot's suggestions come first, apart from the planned items, until taken up. */
const GROUPS: Group[] = [
  { key: 'suggested', label: 'Suggested', open: true, has: (i) => !!i.suggested && i.state === 'planned' },
  { key: 'needs-you', label: 'Your turn', open: true, has: (i) => i.state === 'needs-you' },
  { key: 'active', label: 'In progress', open: true, has: (i) => i.state === 'active' },
  { key: 'waiting', label: 'Waiting', open: true, has: (i) => i.state === 'waiting' },
  { key: 'planned', label: 'Planned', open: false, has: (i) => i.state === 'planned' && !i.suggested },
  { key: 'closed', label: 'Closed items', open: false, has: isClosed },
]

function useBots(): Bot[] {
  const [bots, setBots] = useState<Bot[]>([])
  useEffect(() => {
    const read = () => void window.oyakata.bots().then(setBots, () => {})
    read()
    return window.oyakata.onBotsChanged(read)
  }, [])
  return bots
}

/** A time: only the time of day when it is today. */
function timeText(at: number): string {
  const when = new Date(at)
  return when.toDateString() === new Date().toDateString() ? when.toLocaleTimeString() : when.toLocaleString()
}

const SENT = 'The answer was sent to the session that asked'
const NOT_SENT = 'The answer could not be sent to the session that asked; it is kept here'
const STARTED = 'The session that asked was not running; it was started to take the answer'
const MERGED: Record<string, string> = {
  [SENT]: ' (sent to the session that asked)',
  [NOT_SENT]: ' (it could not be sent to the session that asked)',
  [STARTED]: ' (the session that asked was started to take it)',
}

/** What became of a suggestion, as the log keeps it and as it is shown. */
const SUGGESTION_WORDS: Record<string, string> = { Suggested: 'Suggested', 'Taken up by the person': 'Taken up', 'Canceled: Dismissed': 'Passed on' }

/** The log as shown, newest first: an answer and whether it was sent are one line. */
function logLines(log: Item['log']): { at: number; by: string; what: string }[] {
  const lines: { at: number; by: string; what: string }[] = []
  for (const entry of log) {
    const last = lines.at(-1)
    if (last && last.what.startsWith('Answered: ') && Object.hasOwn(MERGED, entry.what)) {
      last.what += MERGED[entry.what]
      continue
    }
    lines.push({ ...entry })
  }
  return lines.reverse()
}

/** Which of the two was last shown; kept for the page shown again. */
let lastView: 'items' | 'pull-requests' | undefined

export function ItemsPage(props: {
  sessions: readonly Session[]
  pullRequests: PullRequestsPageProps
  onOpenSession: (sessionId: string) => void
  /** Opens the New session page for an item: its title and goal as the first message, started by the person. */
  onStartSession: (item: Item) => void
}) {
  const items = useItems()
  const bots = useBots()
  const [bot, setBot] = useState<string>('')
  const [opened, setOpened] = useState<number | null>(null)
  const [chosenView, setChosenView] = useState(lastView)
  const view = chosenView ?? (items.length === 0 && props.pullRequests.known ? 'pull-requests' : 'items')
  const choose = (next: 'items' | 'pull-requests') => {
    lastView = next
    setChosenView(next)
  }
  const overview = useOverview(view === 'pull-requests')
  const openItems = items.filter((i) => !isClosed(i)).length
  const sessionTitle = (id: string) => props.sessions.find((s) => s.id === id)?.title
  const ownerName = (owner: ItemOwner) =>
    owner === 'person' ? t('You') : 'bot' in owner ? (bots.find((b) => b.id === owner.bot)?.name ?? t('A removed bot')) : (sessionTitle(owner.session) ?? t('A closed session'))
  const byName = (by: string) => (by === 'person' ? t('You') : by === 'look-around' ? t('Looking around') : (sessionTitle(by) ?? by))
  // Only the bots that own items are offered as filters.
  const owning = bots.filter((b) => items.some((i) => i.owner !== 'person' && 'bot' in i.owner && i.owner.bot === b.id))
  // A bot chosen that owns no item now (removed, or its items gone) is no filter: all are shown.
  const chosen = owning.some((b) => b.id === bot) ? bot : ''
  const shown = sortItems(chosen ? items.filter((i) => i.owner !== 'person' && 'bot' in i.owner && i.owner.bot === chosen) : items)

  return (
    <div className="items-page">
      <div className="items-head">
        <h1>{t('Items')}</h1>
        <div className="segmented" role="radiogroup" aria-label={t('What to show')}>
          <button type="button" role="radio" aria-checked={view === 'items'} className={view === 'items' ? 'on' : ''} onClick={() => choose('items')}>
            {t('Items')}{openItems > 0 && <span className="items-count">{openItems}</span>}
          </button>
          <button type="button" role="radio" aria-checked={view === 'pull-requests'} className={view === 'pull-requests' ? 'on' : ''} onClick={() => choose('pull-requests')}>
            {t('Pull requests')}{!!overview.overview?.list.length && <span className="items-count">{overview.overview.list.length}</span>}
          </button>
        </div>
        {view === 'pull-requests' && <button type="button" className="mini items-again" disabled={overview.reading} onClick={overview.again}>{t('Refresh')}</button>}
        {view === 'items' && owning.length > 0 && (
          <select aria-label={t('Bot')} value={chosen} onChange={(e) => setBot(e.target.value)}>
            <option value="">{t('All')}</option>
            {owning.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
      </div>
      {view === 'pull-requests' ? (
        <PullRequestGroups {...props.pullRequests} overview={overview} sessions={props.sessions} onOpenSession={props.onOpenSession} />
      ) : shown.length === 0 ? (
        <p className="items-empty">{t('No items yet. An agent keeps work you care about here with oyakata item, and asks you about it in Your turn.')}</p>
      ) : (
        GROUPS.map((group) => {
          const inGroup = shown.filter(group.has)
          if (!inGroup.length) return null
          return (
            <details key={group.key} className="items-group" open={group.open}>
              <summary>
                {t(group.label)} <span className="items-count">{inGroup.length}</span>
              </summary>
              <ul>
                {inGroup.map((item) => (
                  <ItemRow key={item.n} item={item} open={opened === item.n} onToggle={() => setOpened(opened === item.n ? null : item.n)}
                    ownerName={ownerName} byName={byName} bots={bots} sessions={props.sessions} onOpenSession={props.onOpenSession} onStartSession={props.onStartSession} />
                ))}
              </ul>
            </details>
          )
        })
      )}
    </div>
  )
}

function ItemRow(props: {
  item: Item
  open: boolean
  onToggle: () => void
  ownerName: (owner: ItemOwner) => string
  byName: (by: string) => string
  bots: readonly Bot[]
  sessions: readonly Session[]
  onOpenSession: (sessionId: string) => void
  onStartSession: (item: Item) => void
}) {
  const { item } = props
  const full = item.links.sessions.length + item.links.urls.length >= ITEM_LIMITS.links
  const sessionTitle = (id: string) => props.sessions.find((s) => s.id === id)?.title
  const asker = item.ask ? props.sessions.find((s) => s.id === item.ask!.by) : undefined
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const decide = async (take: boolean) => {
    if (busy) return
    setBusy(true)
    setError('')
    const done = await (take ? window.oyakata.takeItem(item.n) : window.oyakata.dismissItem(item.n)).catch(() => ({ ok: false as const, error: 'It could not be saved.' }))
    setBusy(false)
    if (!done.ok) setError(t(done.error))
  }
  const owner = item.owner === 'person' ? 'person' : 'bot' in item.owner ? item.owner.bot : ''
  const move = async (to: string) => {
    if (busy || to === owner) return
    setBusy(true)
    setError('')
    const failed = () => ({ ok: false as const, error: 'It could not be saved.' })
    let done: Awaited<ReturnType<typeof window.oyakata.assignItem>> = await window.oyakata.assignItem(item.n, to).catch(failed)
    if (!done.ok && done.busy !== undefined) {
      const name = done.busy || props.ownerName(item.owner)
      done = confirm(t('{name} is at work now and may still be on this item. Move it anyway?', { name }))
        ? await window.oyakata.assignItem(item.n, to, true).catch(failed)
        : { ok: true }
    }
    setBusy(false)
    if (!done.ok) setError(t(done.error))
  }
  const passedOn = item.state === 'canceled' && item.log.at(-1)?.what === 'Canceled: Dismissed'
  // What the row says after its title: the question, or what it waits for, or how it ended.
  const said = item.ask?.question ?? item.suggested?.why ?? (item.waitingFor ? t('Waits for {what}', { what: item.waitingFor.text }) : passedOn ? t('Passed on') : item.result)
  return (
    <li className={`items-row ${props.open ? 'open' : ''}`}>
      <button type="button" className="items-pick" aria-expanded={props.open} onClick={props.onToggle}>
        <span className="item-mark" aria-hidden>#{item.n}</span>
        <span className="items-title">{item.title}</span>
        {said && <span className="items-said">{said}</span>}
        <span className="items-owner" title={props.ownerName(item.owner)}>{props.ownerName(item.owner)}</span>
      </button>
      {props.open && (
        <div className="items-detail">
          {item.suggested && item.state === 'planned' && (
            <div className="items-suggested">
              <p><span className="items-label">{t('Why')}</span> {item.suggested.why}</p>
              <p className="items-ask"><span className="items-label">{t('What it would do')}</span> {item.suggested.ask}</p>
              <p className="hint">{t('Suggested by {bot} while looking around. It does nothing until you take it up.', { bot: props.ownerName(item.owner) })}</p>
              <div className="items-actions">
                <button type="button" className="mini" disabled={busy} onClick={() => void decide(false)}>{t('Not this one')}</button>
                <button type="button" className="primary" disabled={busy} onClick={() => void decide(true)}>{t('Do it')}</button>
              </div>
              {error && <p role="alert" className="create-bot-error">{error}</p>}
            </div>
          )}
          {!isClosed(item) && !item.suggested && props.bots.length > 0 && (
            <p>
              <span className="items-label">{t('Owner')}</span>
              <select aria-label={t('Owner')} value={owner} disabled={busy} onChange={(e) => void move(e.target.value)}>
                {owner === '' && <option value="">{props.ownerName(item.owner)}</option>}
                <option value="person">{t('You')}</option>
                {props.bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </p>
          )}
          {!item.suggested && error && <p role="alert" className="create-bot-error">{error}</p>}
          {item.goal && <p><span className="items-label">{t('Goal')}</span> {item.goal}</p>}
          {item.waitingFor?.until !== undefined && <p><span className="items-label">{t('Until')}</span> {timeText(item.waitingFor.until)}</p>}
          {item.ask && (
            <ItemAnswer key={item.ask.at} item={{ n: item.n, ask: item.ask }} askerGone={!asker} answer={(given) => answerOnComputer(item.n, item.ask!.at, asker, given)} onAnswering={() => {}} onSettled={() => {}} />
          )}
          {item.answer && (
            <p><span className="items-label">{t('Your answer')}</span> {item.answer.text} <span className="items-at">{timeText(item.answer.at)}</span></p>
          )}
          {item.result && <p><span className="items-label">{t(item.state === 'canceled' ? 'Why' : 'Result')}</span> {passedOn ? t('Passed on') : item.result}</p>}
          {(item.links.sessions.length > 0 || item.links.urls.length > 0) && (
            <div className="items-links">
              {item.links.sessions.map((id) => {
                const title = sessionTitle(id)
                return title ? <button key={id} type="button" className="mini" onClick={() => props.onOpenSession(id)}>{title}</button> : null
              })}
              {item.links.urls.map((url) => <a key={url} href={url} target="_blank" rel="noreferrer">{url}</a>)}
            </div>
          )}
          {/* A suggestion is taken up first, with its own buttons above. */}
          {!isClosed(item) && !item.suggested && (
            <div className="items-actions">
              <button type="button" className="mini" disabled={full} title={full ? t('This item has as many links as it can hold.') : undefined} onClick={() => props.onStartSession(item)}>{t('Start session')}</button>
            </div>
          )}
          <ol className="items-log" aria-label={t('Log')}>
            {logLines(item.log).map((entry, i) => (
              <li key={i}><span className="items-at">{timeText(entry.at)}</span> {props.byName(entry.by)}: {Object.hasOwn(SUGGESTION_WORDS, entry.what) ? t(SUGGESTION_WORDS[entry.what]!) : entry.what}</li>
            ))}
          </ol>
        </div>
      )}
    </li>
  )
}
