// "Your turn": the sessions waiting for the person (see core's yourTurn.ts), answered one after
// another in one box. The first is open with its answer's last lines and the way to answer it; once
// answered it leaves the list and the next one opens. The answers are those of the chat. Items'
// questions (see items.ts) are among them, by how long each has waited, answered with their choices,
// and the items done for the person, shown until they mark them read. With one that ended comes what
// was to come after it, to start or leave for later; and an item whose pull requests were merged
// asks whether that makes it done. A bot its
// failed wakes paused is there too, to be resumed or kept paused.

import { useState } from 'react'
import { ITEM_DONE_SHOWN, runsChatOnly, vendorById, ITEM_LIMITS, type Item, type ItemAsk, type ItemEnded, type Session, type TurnItem } from '@oyakata/core'
import { AgentMark } from './agentMark'
import { BotFace, type BotPausedByFailures } from './bots'
import { t } from './i18n'
import { finishItem, type ItemMerged } from './items'
import { botProblem } from './ownWords'
import { Overlay } from './palettes'
import { takeUp } from './takeUp'
import * as terminals from './terminalPool'
import { TurnAnswer } from './turnAnswer'
import { agoText } from './usage'
import { ItemAnswer, type ItemAnswerDone, type ItemAnswerGiven } from './itemAnswer'

type Row = { key: string; since: number } & ({ turn: TurnItem } | { item: Item & { ask: ItemAsk } } | { ended: ItemEnded } | { merged: ItemMerged } | { paused: BotPausedByFailures })

export function YourTurn(props: {
  items: readonly TurnItem[]
  /** Items whose question waits for the person. */
  asks: readonly (Item & { ask: ItemAsk })[]
  /** Items done for the person and not yet seen, and those that ended with another to come after. */
  ended: readonly ItemEnded[]
  /** Items whose pull requests were merged. */
  merged: readonly ItemMerged[]
  /** Opens the New session page for an item; nothing starts until it is sent. */
  onStartSession: (item: Item) => void
  /** Bots their failed wakes paused. */
  paused: readonly BotPausedByFailures[]
  sessions: readonly Session[]
  onSent: (item: TurnItem) => void
  onOpen: (item: TurnItem) => void
  /** Shows a session: the one an item's question came from. */
  onOpenSession: (sessionId: string) => void
  onClose: () => void
}) {
  const [picked, setPicked] = useState<string | null>(null)
  // Questions answered here and not yet given to the session that asked, or that could not be:
  // shown until then (or until this closes), so what became of the answer can be seen.
  const [held, setHeld] = useState<ReadonlyMap<number, Item & { ask: ItemAsk }>>(new Map())
  const hold = (item: Item & { ask: ItemAsk }) => setHeld((was) => new Map(was).set(item.n, item))
  const release = (n: number) => setHeld((was) => {
    const next = new Map(was)
    next.delete(n)
    return next
  })
  const asks = [...props.asks, ...[...held.values()].filter((h) => !props.asks.some((a) => a.n === h.n))]
  const rows: Row[] = [
    ...props.items.map((turn) => ({ key: turn.session.id, since: turn.since, turn })),
    ...asks.map((item) => ({ key: `item:${item.n}:${item.ask.at}`, since: item.ask.at, item })),
    // Only the first of many, so the box stays short: the rest follow as these are read.
    ...props.ended.slice(0, ITEM_DONE_SHOWN).map((ended) => ({ key: `done:${ended.n}:${ended.at}`, since: ended.at, ended })),
    ...props.merged.map((merged) => ({ key: `merged:${merged.item.n}`, since: merged.item.updatedAt, merged })),
    ...props.paused.map((paused) => ({ key: `${paused.look ? 'look' : 'paused'}:${paused.bot.id}:${paused.at}`, since: paused.at, paused })),
  ].sort((a, b) => a.since - b.since)
  const open = rows.find((row) => row.key === picked) ?? rows[0]
  const now = Date.now()
  return (
    <Overlay label={t('Your turn')} className="your-turn" onClose={props.onClose}>
      <div className="palette-head">
        <h1>{t('Your turn')}</h1>
        <button type="button" className="mini" onClick={props.onClose}>{t('Close')}</button>
      </div>
      {rows.length === 0 ? <p className="palette-empty">{t('Nothing is waiting for you.')}</p> : (
        <ol className="turn-list">
          {rows.map((row) => {
            const expanded = row === open
            if ('paused' in row) {
              const { bot, at, failed } = row.paused
              // The button goes with its row: the keyboard stays in the box.
              const settle = (e: { currentTarget: HTMLElement }) => {
                e.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus()
                if (expanded) setPicked(null)
              }
              return (
                <li key={row.key} className={expanded ? 'open' : ''}>
                  <div className="turn-row">
                    <button type="button" className="turn-pick" aria-expanded={expanded} onClick={() => setPicked(row.key)}>
                      <BotFace bot={bot} />
                      <span className="turn-title">{bot.name}</span>
                      <span className="turn-meta">{[t('Bot'), row.paused.look ? t('Not looking around') : t('Paused'), agoText(at, now)].join(' · ')}</span>
                    </button>
                    {row.paused.look ? (
                      // Looking around is turned on again in the bot's settings, as it was turned on.
                      <button type="button" className="mini" onClick={(e) => {
                        settle(e)
                        window.oyakata.lookFailureSeen(bot.id, at)
                      }}>{t('Mark as read')}</button>
                    ) : (
                      <>
                        <button type="button" className="mini" onClick={(e) => {
                          settle(e)
                          window.oyakata.botFailureSeen(bot.id, at)
                        }}>{t('Keep paused')}</button>
                        <button type="button" className="mini" onClick={(e) => {
                          settle(e)
                          void window.oyakata.botFailureResume(bot.id, at)
                        }}>{t('Resume')}</button>
                      </>
                    )}
                  </div>
                  {expanded && <p className="turn-done">{row.paused.look ? t('Its looks failed ten times in a row, so it stopped looking around: {reason} Turn it on again in its settings.', { reason: botProblem(failed, t) }) : t('It could not wake by itself three times in a row: {reason}', { reason: botProblem(failed, t) })}</p>}
                </li>
              )
            }
            if ('merged' in row) {
              return (
                <MergedRow key={row.key} of={row.merged} ago={agoText(row.since, now)} expanded={expanded} onPick={() => setPicked(row.key)} onSettled={() => setPicked(null)} />
              )
            }
            if ('ended' in row) {
              const { ended } = row
              const told = ended.canceled ? t('This item was canceled.') : (ended.result ?? (ended.next.length ? '' : t('Done')))
              return (
                <li key={row.key} className={expanded ? 'open' : ''}>
                  <div className="turn-row">
                    <button type="button" className="turn-pick" aria-expanded={expanded} onClick={() => setPicked(row.key)}>
                      <span className="item-mark" aria-hidden>#{ended.n}</span>
                      {ended.title && <span className="turn-title">{ended.title}</span>}
                      <span className="turn-meta">{[t('Item'), ended.canceled ? t('Canceled') : t('Done'), agoText(row.since, now)].join(' · ')}</span>
                    </button>
                    {ended.unseen !== undefined && (
                      <button type="button" className="mini" onClick={(e) => {
                        e.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus()
                        window.oyakata.itemSeen(ended.n, ended.unseen!)
                        if (expanded && !ended.next.length) setPicked(null)
                      }}>{t('Mark as read')}</button>
                    )}
                  </div>
                  {expanded && told && <p className="turn-done">{told}</p>}
                  {expanded && ended.next.length > 0 && <NextItems items={ended.next} canceled={ended.canceled} onStart={props.onStartSession} />}
                </li>
              )
            }
            if ('item' in row) {
              const { item } = row
              const asker = props.sessions.find((s) => s.id === item.ask.by)
              return (
                <li key={row.key} className={expanded ? 'open' : ''}>
                  <div className="turn-row">
                    <button type="button" className="turn-pick" aria-expanded={expanded} onClick={() => setPicked(row.key)}>
                      <span className="item-mark" aria-hidden>#{item.n}</span>
                      <span className="turn-title">{item.title}</span>
                      <span className="turn-meta">{[t('Item'), asker?.title, agoText(item.ask.at, now)].filter(Boolean).join(' · ')}</span>
                    </button>
                    {asker && <button type="button" className="mini" onClick={() => props.onOpenSession(asker.id)}>{t('Open')}</button>}
                  </div>
                  {expanded && (
                    <ItemAnswer
                      key={row.key}
                      item={item}
                      askerGone={!asker}
                      autoFocus
                      answer={(given) => answerOnComputer(item.n, item.ask.at, asker, given)}
                      onAnswering={() => {
                        hold(item)
                        setPicked(row.key)
                      }}
                      onSettled={(sent) => {
                        if (!sent) return
                        release(item.n)
                        setPicked(null)
                      }}
                    />
                  )}
                </li>
              )
            }
            const item = row.turn
            const { session } = item
            return (
              <li key={row.key} className={expanded ? 'open' : ''}>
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
                    send={async (text) => (await takeUp(session)) && (await terminals.sendMessage(session.id, text, session.vendor, [], 'answer', ANSWER_WAIT_MS))}
                    ready={() => void takeUp(session)}
                    // A chat with no terminal has none to show; its row's Open goes to it.
                    onShowTerminal={runsChatOnly(session) ? undefined : () => props.onOpen(item)}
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
      {props.ended.length > ITEM_DONE_SHOWN && <p className="turn-more">{t('{n} more items done; they show here as these are read.', { n: props.ended.length - ITEM_DONE_SHOWN })}</p>}
    </Overlay>
  )
}

/** How long an answer waits for a chat to open its conversation, before it is told as not sent (and is not sent after). */
export const ANSWER_WAIT_MS = 90_000

/** The items to come after one that ended, each to start or leave for later. */
function NextItems(props: { items: readonly Item[]; canceled: boolean; onStart: (item: Item) => void }) {
  const [error, setError] = useState('')
  return (
    <>
      <ul className="turn-next" aria-label={t('What comes next')}>
        {props.items.map((item) => {
          const full = item.links.sessions.length + item.links.urls.length >= ITEM_LIMITS.links
          return (
            <li key={item.n}>
              <span className="turn-next-title">{t(props.canceled ? 'Was to come next: #{n} {title}' : 'Next: #{n} {title}', { n: item.n, title: item.title })}</span>
              <button type="button" className="mini" onClick={(e) => {
                e.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus()
                void window.oyakata.leaveItemForLater(item.n).catch(() => ({ ok: false as const, error: 'It could not be saved.' })).then((left) => setError(left.ok ? '' : t(left.error)))
              }}>{t('Later')}</button>
              <button type="button" className="primary" disabled={full} title={full ? t('This item has as many links as it can hold.') : undefined} onClick={() => props.onStart(item)}>{t('Start now')}</button>
            </li>
          )
        })}
      </ul>
      {error && <p role="alert" className="turn-merged item-note error">{error}</p>}
    </>
  )
}

/** An item whose pull requests were merged: done by that, or more to do. */
function MergedRow(props: { of: ItemMerged; ago: string; expanded: boolean; onPick: () => void; onSettled: () => void }) {
  const { item, pullRequests } = props.of
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  /** `change` gives undefined when the person said no to what it asked them: the row stays as it is. */
  const settle = async (e: { currentTarget: HTMLElement }, change: () => Promise<string | null | undefined>) => {
    if (busy) return
    e.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus()
    setBusy(true)
    const why = await change()
    setBusy(false)
    setError(why ? t(why) : '')
    if (why === null) props.onSettled()
  }
  const notYet = () => window.oyakata.itemNotDoneBy(item.n, pullRequests.map((pr) => pr.url)).then((said) => (said.ok ? null : said.error), () => 'It could not be saved.')
  // Once it is done the question is answered: opened again later, the item is not asked about for the same ones.
  const done = async () => {
    const why = await finishItem(item.n)
    if (why === null) await notYet()
    return why
  }
  return (
    <li className={props.expanded ? 'open' : ''}>
      <div className="turn-row">
        <button type="button" className="turn-pick" aria-expanded={props.expanded} onClick={props.onPick}>
          <span className="item-mark" aria-hidden>#{item.n}</span>
          <span className="turn-title">{item.title}</span>
          <span className="turn-meta">{[t('Item'), t('Merged'), props.ago].join(' · ')}</span>
        </button>
      </div>
      {props.expanded && (
        <>
          <p className="turn-merged">{t('Merged: {pullRequests}. Is this item done?', { pullRequests: pullRequests.map((pr) => [`#${pr.number}`, pr.title].filter(Boolean).join(' ')).join(', ') })}</p>
          <div className="turn-merged-acts items-actions">
            <button type="button" className="mini" disabled={busy} onClick={(e) => void settle(e, notYet)}>{t('Not yet')}</button>
            <button type="button" className="primary" disabled={busy} onClick={(e) => void settle(e, done)}>{t('Mark as done')}</button>
          </div>
          {error && <p role="alert" className="turn-merged item-note error">{error}</p>}
        </>
      )}
    </li>
  )
}

/**
 * The person's answer to item n's question, given on the computer: kept on the item, then typed to
 * the session that asked (`asker`, while it is there), and whether that went noted on the item.
 */
export async function answerOnComputer(n: number, askedAt: number, asker: Session | undefined, given: ItemAnswerGiven): Promise<ItemAnswerDone> {
  const kept = await window.oyakata.answerItem(n, given, askedAt)
  if (!kept.ok) return kept
  const sent = asker ? await (async () => (await takeUp(asker)) && (await terminals.sendMessage(asker.id, kept.message, asker.vendor, [], 'answer', ANSWER_WAIT_MS)))().catch(() => false) : false
  window.oyakata.itemAnswerSent(n, sent)
  return { ok: true, sent }
}
