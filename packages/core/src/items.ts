// Items: the pieces of work a person cares about, each with a state, an owner and at most one open
// question for the person. Agents write them with `oyakata item` (itemCommand.ts); the person
// answers and moves them in the app. The main process keeps them (items.json) and is the only
// writer: every change goes through `changeItem` here, which says what is allowed and why not.
//
// States: planned, active (in progress), waiting (on something named), needs-you (a question for
// the person), done and canceled. Only the owner moves an item; a session the item links to may
// add notes and links. A closed item is opened again before it is changed.
//
// An item a bot adds in its conversation with the person (asked for there, then worked on out of
// sight) is told to the person once it is done: "Your turn" shows it until they have seen it.
//
// A bot that looks around (lookAround.ts) suggests items nobody asked for: planned, marked as
// suggested, and left alone (by the bot too) until the person takes one up, or cancels it.
//
// The person adds items too. One they start a session from is that session's to move (`start`), so
// that it can say when it is done; they are told then as of one they asked a bot for. An item may
// come after one other (`after`): it says so while that one is open, and nothing starts by itself. Once
// that one is closed, "Your turn" asks the person whether to start it, or leave it for later. One the
// person themselves cancels leaves the line: those after it take its place, and nothing is asked.

import { replyExcerpt } from './chatQuote.ts'
import { unknownKeys } from './unknownKeys.ts'

/** Of an item, in the order a list shows them. */
export const ITEM_STATES = ['needs-you', 'active', 'waiting', 'planned', 'done', 'canceled'] as const
export type ItemState = (typeof ITEM_STATES)[number]

/** Who moves an item: a bot (see bots.ts), the session that added it, or the person. */
export type ItemOwner = { bot: string } | { session: string } | 'person'

export interface ItemAsk {
  question: string
  /** Two to six. */
  choices: string[]
  /** The choice the asker recommends, from 0. */
  recommended?: number
  detail?: string
  /** The session that asked: the answer goes to it. */
  by: string
  at: number
}

export interface ItemLogLine {
  at: number
  /** A session ID, or "person". */
  by: string
  what: string
}

export interface Item {
  /** Numbered on this computer, never used again. */
  n: number
  title: string
  /** What done looks like. */
  goal?: string
  state: ItemState
  owner: ItemOwner
  /** The item this one comes after (its number): one at most, and never round in a circle. */
  after?: number
  /** Its turn came, and the person left it for later or started a session for it: it is not asked about again. */
  later?: true
  /** Pull requests merged for it (their addresses) that the person said do not make it done. */
  notDoneBy?: string[]
  /** What it waits for, while waiting; `until`: when to look at it again. */
  waitingFor?: { text: string; until?: number }
  /** The open question, while it needs the person. */
  ask?: ItemAsk
  /** The last answer the person gave, until the next question. */
  answer?: { text: string; at: number }
  /** A word on how it ended, once done or canceled. */
  result?: string
  links: { sessions: string[]; urls: string[] }
  log: ItemLogLine[]
  createdAt: number
  updatedAt: number
  closedAt?: number
  /** Added by the person, or in a bot's conversation with them: they asked for it, and are told when it is done. */
  fromPerson?: true
  /** Done, and not yet seen by the person who asked for it. */
  doneUnseen?: true
  /** Suggested by its bot looking around, nobody having asked: why, and what the bot would do. Left alone until the person takes it up. */
  suggested?: { why: string; ask: string }
  /**
   * A suggestion the person took up (when), which its bot has not been given yet. Kept here, with the
   * taking up itself, so the two are saved together and the bot is owed it until it is told.
   */
  owed?: number
  /** With `owed`: what the bot is owed is an item the person moved to it, not a suggestion taken up. */
  moved?: true
}

export const ITEM_LIMITS = {
  title: 120,
  goal: 500,
  waiting: 200,
  result: 500,
  question: 500,
  choice: 120,
  choicesMin: 2,
  choicesMax: 6,
  detail: 2000,
  note: 500,
  log: 50,
  links: 20,
} as const

/** Who makes a change: a session (and the bot whose conversation it is), or the person in the app. */
export type ItemActor =
  | { session: string; bot?: string; /** The bot's conversation with the person. */ home?: boolean }
  /** A bot looking around (lookAround.ts): it only suggests. */
  | { lookAround: string }
  | 'person'

export type ItemChange =
  | { kind: 'add'; title: string; goal?: string; after?: number; links?: { sessions: string[]; urls: string[] } }
  | { kind: 'set'; to: 'active' | 'planned' }
  | { kind: 'set'; to: 'waiting'; text: string; until?: number }
  | { kind: 'ask'; question: string; choices: string[]; recommended?: number; detail?: string }
  | { kind: 'note'; text: string }
  /** Only the fields the person edited. Empty details take them away. */
  | { kind: 'edit'; title?: string; goal?: string }
  | { kind: 'link'; sessions: string[]; urls: string[] }
  /** It comes after item `after`, or after none (null). */
  | { kind: 'after'; after: number | null }
  /** The person leaves an item whose turn came for later. */
  | { kind: 'later' }
  /** The person says it is not done by these pull requests, merged for it. */
  | { kind: 'not-done-by'; urls: string[] }
  /** The person starts a session from it: linked, and its owner when nobody else has it (`ownerGone`: the session that had it is gone), but for a plain terminal (`shell`), which cannot say it is done. */
  | { kind: 'start'; session: string; ownerGone?: boolean; shell?: boolean }
  /** `anyway`: the person's word for it while a session it links to is at work. */
  | { kind: 'done'; result?: string; force?: { reason: string }; anyway?: boolean }
  /** `botRemoved`: its bot is gone, which is not the person's own word on it: those after it stay, and are asked about. */
  | { kind: 'cancel'; reason: string; botRemoved?: true }
  /** The person opens a closed one again. `ownerGone`: who had it is gone, so it is the person's. */
  | { kind: 'reopen'; ownerGone?: boolean }
  /** The person's answer to the open question: one of its choices, or words of their own. */
  | { kind: 'answer'; choice?: number; text?: string }
  /** The person has seen that it is done: the time it was done that they saw (an older one leaves a newer ending unseen). */
  | { kind: 'seen'; closedAt?: number }
  /** A bot looking around suggests it. */
  | { kind: 'suggest'; title: string; why: string; ask: string }
  /** The person takes up a suggested item: it is its bot's to do now. */
  | { kind: 'take' }
  /** The person moves it to a bot, or takes it themselves. `name`: the new owner, for the log. `askTo`: the session an answer to an open question goes to now. */
  | { kind: 'assign'; to: { bot: string } | 'person'; name: string; askTo?: string }

export interface ItemWorld {
  now: number
  /** Whether a session is at work now (a linked one still working keeps an item from being done). */
  working: (sessionId: string) => boolean
}

export type ItemChangeResult = { ok: true; items: Item[]; item: Item; said: string } | { ok: false; error: string }

const refuse = (error: string): ItemChangeResult => ({ ok: false, error: `oyakata: ${error}` })

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** Checks a text's length; refused, never cut: a long one belongs in a file, linked. */
function tooLong(what: string, text: string, max: number): string | null {
  return text.length > max ? `the ${what} is longer than ${max} characters; put the rest in a file and link it with oyakata item link` : null
}

export function isClosed(item: Pick<Item, 'state'>): boolean {
  return item.state === 'done' || item.state === 'canceled'
}

export function ownerOf(actor: ItemActor): ItemOwner {
  if (actor === 'person') return 'person'
  if ('lookAround' in actor) return { bot: actor.lookAround }
  return actor.bot ? { bot: actor.bot } : { session: actor.session }
}

/** Whether the actor owns the item: the person always may act on it. */
export function ownsItem(item: Pick<Item, 'owner'>, actor: ItemActor): boolean {
  if (actor === 'person') return true
  if ('lookAround' in actor) return false
  const owner = item.owner
  if (owner === 'person') return false
  return 'bot' in owner ? owner.bot === actor.bot : owner.session === actor.session
}

function byOf(actor: ItemActor): string {
  return actor === 'person' ? 'person' : 'lookAround' in actor ? 'look-around' : actor.session
}

function logged(item: Item, actor: ItemActor, what: string, now: number): Item {
  return { ...item, updatedAt: now, log: [...item.log, { at: now, by: byOf(actor), what }].slice(-ITEM_LIMITS.log) }
}

/**
 * A session an item links to started work: the item, planned or waiting, is in progress now (one
 * that needs the person, or is closed, stays as it is). The changed items' numbers, with the list.
 */
export function itemsWorkStarted(items: readonly Item[], sessionId: string, now: number): { items: Item[]; changed: number[] } {
  const changed: number[] = []
  const next = items.map((item) => {
    if ((item.state !== 'planned' && item.state !== 'waiting') || !item.links.sessions.includes(sessionId)) return item
    changed.push(item.n)
    const { waitingFor: _waiting, ...rest } = item
    return logged({ ...rest, state: 'active' }, { session: sessionId }, 'In progress: a session it links to started work', now)
  })
  return { items: next, changed }
}

/** The bots were given the suggestions taken up in items `given`: they are owed them no more. The same list when none was. */
export function itemsGiven(items: readonly Item[], given: readonly number[]): readonly Item[] {
  if (!items.some((i) => i.owed !== undefined && given.includes(i.n))) return items
  return items.map((item) => {
    if (item.owed === undefined || !given.includes(item.n)) return item
    const { owed: _owed, moved: _moved, ...rest } = item
    return rest
  })
}

function mergedLinks(links: Item['links'], add: { sessions: string[]; urls: string[] }): Item['links'] | null {
  const sessions = [...new Set([...links.sessions, ...add.sessions])]
  const urls = [...new Set([...links.urls, ...add.urls])]
  return sessions.length + urls.length > ITEM_LIMITS.links ? null : { sessions, urls }
}

/** The item an open one still waits its turn after: the one it comes after, while that is open. */
export function itemBefore(items: readonly Item[], item: Pick<Item, 'after' | 'state'>): Item | undefined {
  if (item.after === undefined || isClosed(item)) return undefined
  return items.find((i) => i.n === item.after && !isClosed(i))
}

/** Whether its turn came: planned after an item that is closed (or was moved out of the list since). */
export function itemTurnCame(items: readonly Item[], item: Item): boolean {
  return item.state === 'planned' && !item.suggested && item.after !== undefined && !items.some((i) => i.n === item.after && !isClosed(i))
}

/** An item that ended, as "Your turn" tells of it. */
export interface ItemEnded {
  n: number
  /** None once it was moved out of the list. */
  title?: string
  canceled: boolean
  result?: string
  at: number
  /** Done for the person, and not yet seen: when, to mark that ending seen. */
  unseen?: number
  /** The items whose turn came with it, for the person to start or leave. */
  next: Item[]
}

/**
 * What ended that "Your turn" tells the person of, the first first: items done for them and not yet
 * seen, and those another item came after. A bot's own items are not asked about: it goes on itself.
 */
export function itemsEnded(items: readonly Item[]): ItemEnded[] {
  const next = new Map<number, Item[]>()
  for (const item of items) {
    if (item.later || (item.owner !== 'person' && 'bot' in item.owner) || !itemTurnCame(items, item)) continue
    next.set(item.after!, [...(next.get(item.after!) ?? []), item])
  }
  const numbers = new Set([...itemsDoneUnseen(items).map((i) => i.n), ...next.keys()])
  return [...numbers].map((n): ItemEnded => {
    const item = items.find((i) => i.n === n)
    const following = (next.get(n) ?? []).sort((a, b) => a.n - b.n)
    const at = item ? (item.closedAt ?? item.updatedAt) : Math.max(...following.map((i) => i.updatedAt))
    return {
      n,
      ...(item ? { title: item.title } : {}),
      canceled: item?.state === 'canceled',
      ...(item?.result ? { result: item.result } : {}),
      at,
      ...(item?.doneUnseen ? { unseen: at } : {}),
      next: following,
    }
  }).sort((a, b) => a.at - b.at)
}

/**
 * Whether the person is asked if it is done once its pull requests are merged: one under way that
 * they asked for, or that another item comes after. An agent's own is left to the agent.
 */
export function asksWhenMerged(items: readonly Item[], item: Item): boolean {
  if (item.state !== 'active' && item.state !== 'waiting') return false
  if (item.owner !== 'person' && 'bot' in item.owner) return false
  return !!item.fromPerson || items.some((i) => i.after === item.n && i.state === 'planned')
}

/** Those planned after `canceled`, which the person canceled, take its place: after what it came after while that is open, else after none. */
function withoutCanceled(items: readonly Item[], canceled: Item, now: number): Item[] {
  const before = items.find((i) => i.n === canceled.after && !isClosed(i))?.n
  return items.map((item) => {
    if (item.after !== canceled.n || isClosed(item)) return item
    const { after: _after, later: _later, ...rest } = item
    return logged({ ...rest, ...(before !== undefined ? { after: before } : {}) }, 'person', before !== undefined ? `Comes after #${before}` : 'Comes after no other item', now)
  })
}

/** Whether item n may come after item `after`; else why not. */
function afterRefusal(items: readonly Item[], n: number, after: number): string | null {
  if (after === n) return `item ${n} cannot come after itself`
  const before = items.find((i) => i.n === after)
  if (!before) return `there is no item ${after} to come after; see oyakata item list`
  if (isClosed(before)) return `item ${after} is ${before.state === 'done' ? 'done' : 'canceled'} already; nothing waits for it`
  if (before.suggested) return `item ${after} is a suggestion the person has not taken up; nothing comes after it yet`
  const seen = new Set<number>()
  for (let at: Item | undefined = before; at?.after !== undefined && !seen.has(at.n); at = items.find((i) => i.n === at!.after)) {
    if (at.after === n) return `item ${after} comes after item ${n} already, so item ${n} cannot come after it`
    seen.add(at.n)
  }
  return null
}

/** The items item n (0: one not added yet) may come after, the lowest number first. */
export function itemsToFollow(items: readonly Item[], n: number): Item[] {
  return items.filter((i) => afterRefusal(items, n, i.n) === null).sort((a, b) => a.n - b.n)
}

/** Whether the person starting a session from the item makes it that session's: their own item, or one of a session that is gone. */
export function startTakesItem(item: Pick<Item, 'owner'>, ownerGone: boolean): boolean {
  return item.owner === 'person' || ('session' in item.owner && ownerGone)
}

/** Include numbers moved aside without passing the whole list as function arguments. */
export function lastItemNumber(items: readonly Pick<Item, 'n'>[], lastUsed = 0): number {
  return items.reduce((last, item) => Math.max(last, item.n), lastUsed)
}

/** The number the next item takes. */
export function nextItemNumber(items: readonly Pick<Item, 'n'>[], lastUsed = 0): number {
  return lastItemNumber(items, lastUsed) + 1
}

/**
 * Makes a change to item `n` (for `add`, a new item numbered `n`), or says why it may not be made.
 * Returns all the items as they are after it.
 */
export function changeItem(items: readonly Item[], n: number, change: ItemChange, actor: ItemActor, world: ItemWorld): ItemChangeResult {
  const { now } = world
  // A bot looking around only suggests, and only it does.
  if ((actor !== 'person' && 'lookAround' in actor) !== (change.kind === 'suggest')) return refuse(change.kind === 'suggest' ? 'only a bot looking around suggests items' : 'a bot looking around only suggests items')
  if (change.kind === 'suggest') {
    const title = oneLine(change.title)
    const why = change.why.trim()
    const ask = change.ask.trim()
    if (!title || !why || !ask) return refuse('a suggestion has a title, why, and what to do')
    const long = tooLong('title', title, ITEM_LIMITS.title) ?? tooLong('reason', why, ITEM_LIMITS.goal) ?? tooLong('request', ask, ITEM_LIMITS.goal)
    if (long) return refuse(long)
    if (items.some((i) => i.n === n)) return refuse(`item ${n} is there already`)
    const item: Item = { n, title, state: 'planned', owner: ownerOf(actor), links: { sessions: [], urls: [] }, log: [{ at: now, by: byOf(actor), what: 'Suggested' }], createdAt: now, updatedAt: now, suggested: { why, ask } }
    return { ok: true, items: [...items, item], item, said: `Suggested item ${n}: ${title}` }
  }
  if (change.kind === 'add') {
    const title = oneLine(change.title)
    if (!title) return refuse('give the item a title, as in: oyakata item add "Release 1.2"')
    const long = tooLong('title', title, ITEM_LIMITS.title) ?? (change.goal ? tooLong('goal', change.goal.trim(), ITEM_LIMITS.goal) : null)
    if (long) return refuse(long)
    const links = mergedLinks({ sessions: [], urls: [] }, change.links ?? { sessions: [], urls: [] })
    if (!links) return refuse(`an item links to at most ${ITEM_LIMITS.links} sessions and addresses`)
    if (items.some((i) => i.n === n)) return refuse(`item ${n} is there already`)
    const cannot = change.after === undefined ? null : afterRefusal(items, n, change.after)
    if (cannot) return refuse(cannot)
    const goal = change.goal?.trim()
    const item: Item = {
      n,
      title,
      ...(goal ? { goal } : {}),
      state: 'planned',
      owner: ownerOf(actor),
      ...(change.after !== undefined ? { after: change.after } : {}),
      links,
      log: [{ at: now, by: byOf(actor), what: 'Added' }],
      createdAt: now,
      updatedAt: now,
      ...(actor === 'person' || ('session' in actor && actor.bot && actor.home) ? { fromPerson: true as const } : {}),
    }
    return { ok: true, items: [...items, item], item, said: `Added item ${n}: ${title}` }
  }
  const index = items.findIndex((i) => i.n === n)
  const was = items[index]
  if (!was) return refuse(`there is no item ${n}; see oyakata item list`)
  if (actor !== 'person' && 'lookAround' in actor) return refuse('a bot looking around only suggests items')
  const owner = ownsItem(was, actor)
  const linked = actor !== 'person' && was.links.sessions.includes(actor.session)
  // A suggestion is left alone until the person takes it up (or cancels it): nobody asked for it.
  if (was.suggested && actor !== 'person') return refuse(`item ${n} is a suggestion the person has not taken up; it is left alone until they do`)
  if (change.kind === 'take') {
    if (actor !== 'person') return refuse('only the person takes up a suggestion')
    if (!was.suggested) return refuse(`item ${n} is not a suggestion`)
    const { suggested, ...taken } = was
    const item: Item = { ...taken, goal: was.goal ?? suggested.ask, owed: now }
    const next = [...items]
    next[index] = logged(item, actor, 'Taken up by the person', now)
    return { ok: true, items: next, item: next[index]!, said: `Item ${n} taken up` }
  }
  if (change.kind === 'start') {
    if (actor !== 'person') return refuse('only the person starts a session from an item')
    if (was.suggested) return refuse(`item ${n} is a suggestion the person has not taken up`)
  }
  // Notes and links are open to the sessions the item links to; the rest is the owner's.
  if (!owner && !((change.kind === 'note' || change.kind === 'link') && linked)) {
    return refuse(`item ${n} is not this session's to change; its owner changes it (a session it links to may add notes and links)`)
  }
  if (change.kind === 'assign') {
    if (actor !== 'person') return refuse('only the person moves an item to another owner')
    if (was.suggested) return refuse(`item ${n} is a suggestion the person has not taken up`)
    if (isClosed(was)) return refuse(`item ${n} is ${was.state === 'done' ? 'done' : 'canceled'}`)
    const same = change.to === 'person' ? was.owner === 'person' : was.owner !== 'person' && 'bot' in was.owner && was.owner.bot === change.to.bot
    if (same) return refuse(`item ${n} is ${change.name}’s already`)
    // Its state, links and question stay; a bot it goes to is owed the news of it.
    const { owed: _owed, moved: _moved, ...kept } = was
    // An open question goes with it only where its answer can reach the new owner. Else it is dropped
    // (kept in the log): answered, it would go back to the one told to leave the item.
    const { ask: open, ...rest } = kept
    const goes = open && change.to !== 'person' && change.askTo ? { ...open, by: change.askTo } : undefined
    const item: Item = {
      ...rest,
      owner: change.to,
      ...(goes ? { ask: goes } : {}),
      ...(open && !goes ? { state: 'active' as const } : {}),
      ...(change.to !== 'person' ? { owed: now, moved: true as const } : {}),
    }
    const next = [...items]
    const at = logged(item, actor, `Moved to ${change.name}`, now)
    next[index] = open && !goes ? logged(at, actor, `The open question was dropped: ${open.question}`, now) : at
    return { ok: true, items: next, item: next[index]!, said: `Item ${n} moved to ${change.name}` }
  }
  if (change.kind === 'answer' && actor !== 'person') return refuse('only the person answers an item’s question')
  if (change.kind === 'seen') {
    if (actor !== 'person') return refuse('only the person sees an item done')
    if (!was.doneUnseen) return { ok: true, items: [...items], item: was, said: `Item ${n} was seen already` }
    if (change.closedAt !== undefined && change.closedAt !== was.closedAt) return refuse(`item ${n} was done again since; its new ending is not seen yet`)
    const { doneUnseen: _seen, ...seen } = was
    const next = [...items]
    next[index] = seen
    return { ok: true, items: next, item: seen, said: `Item ${n} seen` }
  }
  const reopens = change.kind === 'set' && change.to === 'active'
  if (isClosed(was) && !reopens && change.kind !== 'note' && change.kind !== 'link' && change.kind !== 'reopen' && change.kind !== 'not-done-by') {
    return refuse(`item ${n} is ${was.state === 'done' ? 'done' : 'canceled'}; open it again first with oyakata item set ${n} --active`)
  }
  const put = (item: Item, said: string): ItemChangeResult => {
    const next = [...items]
    next[index] = item
    return { ok: true, items: next, item, said }
  }
  // Moving on from a question leaves it: the person is not asked something no longer asked.
  const open = ({ ask: _ask, waitingFor: _waiting, result: _result, closedAt: _closed, doneUnseen: _unseen, suggested: _suggested, ...rest }: Item): Item => rest
  /** The same, to be closed: nothing of it is owed its bot any more. */
  const ended = (item: Item): Item => {
    const { owed: _owed, moved: _moved, ...rest } = open(item)
    return rest
  }
  switch (change.kind) {
    case 'set': {
      if (change.to === 'waiting') {
        const text = oneLine(change.text)
        if (!text) return refuse(`say what item ${n} waits for, as in: oyakata item set ${n} --waiting "the review of the release notes"`)
        const long = tooLong('reason it waits', text, ITEM_LIMITS.waiting)
        if (long) return refuse(long)
        if (change.until !== undefined && change.until <= now) return refuse('--until is in the past')
        const item = { ...open(was), state: 'waiting' as const, waitingFor: { text, ...(change.until !== undefined ? { until: change.until } : {}) } }
        return put(logged(item, actor, `Waiting: ${text}`, now), `Item ${n} waits: ${text}`)
      }
      const item = { ...open(was), state: change.to }
      const what = isClosed(was) ? 'Opened again' : change.to === 'active' ? 'In progress' : 'Planned'
      return put(logged(item, actor, what, now), `Item ${n}: ${what.toLowerCase()}`)
    }
    case 'ask': {
      const question = change.question.trim()
      if (!question) return refuse(`give the question, as in: oyakata item ask ${n} "Ship it today?" --choice Yes --choice "Wait for the review"`)
      const choices = change.choices.map(oneLine)
      if (choices.length < ITEM_LIMITS.choicesMin || choices.length > ITEM_LIMITS.choicesMax) {
        return refuse(`give ${ITEM_LIMITS.choicesMin} to ${ITEM_LIMITS.choicesMax} choices, each with --choice`)
      }
      if (choices.some((c) => !c)) return refuse('a choice is empty')
      if (new Set(choices.map((c) => c.toLowerCase())).size !== choices.length) return refuse('two choices are the same')
      const long =
        tooLong('question', question, ITEM_LIMITS.question) ??
        choices.map((c) => tooLong('choice', c, ITEM_LIMITS.choice)).find(Boolean) ??
        (change.detail ? tooLong('detail', change.detail.trim(), ITEM_LIMITS.detail) : null)
      if (long) return refuse(long)
      if (change.recommended !== undefined && !(change.recommended >= 0 && change.recommended < choices.length)) {
        return refuse(`--recommend gives the number of one of the choices, 1 to ${choices.length}`)
      }
      if (actor === 'person') return refuse('the person answers questions, and asks none')
      if (was.state === 'needs-you' && was.ask) return refuse(`item ${n} has a question open already; an item asks one at a time`)
      const detail = change.detail?.trim()
      const ask: ItemAsk = { question, choices, ...(change.recommended !== undefined ? { recommended: change.recommended } : {}), ...(detail ? { detail } : {}), by: actor.session, at: now }
      const { answer: _answer, ...rest } = open(was)
      return put(logged({ ...rest, state: 'needs-you', ask }, actor, `Asked: ${question}`, now), `Item ${n} asks the person: ${question}`)
    }
    case 'answer': {
      const ask = was.ask
      if (was.state !== 'needs-you' || !ask) return refuse(`item ${n} has no question open`)
      const own = change.text?.trim()
      const text = change.choice !== undefined ? ask.choices[change.choice] : own
      if (!text) return refuse('give one of the choices, or an answer of your own')
      const item: Item = { ...open(was), state: 'active', answer: { text, at: now } }
      return put(logged(item, actor, `Answered: ${text}`, now), `Answered item ${n}: ${text}`)
    }
    case 'note': {
      const text = change.text.trim()
      if (!text) return refuse('the note is empty')
      const long = tooLong('note', text, ITEM_LIMITS.note)
      if (long) return refuse(long)
      return put(logged(was, actor, text, now), `Noted on item ${n}`)
    }
    case 'edit': {
      if (actor !== 'person') return refuse('only the person changes an item’s title and details')
      if (isClosed(was)) return refuse(`item ${n} is ${was.state === 'done' ? 'done' : 'canceled'}`)
      const title = change.title === undefined ? was.title : oneLine(change.title)
      if (!title) return refuse('give the item a title')
      const goal = change.goal === undefined ? (was.goal ?? '') : change.goal.trim()
      // One an agent gave a longer text before the limits may keep it: only what is changed is checked.
      const long = (title === was.title ? null : tooLong('title', title, ITEM_LIMITS.title)) ?? (goal === (was.goal ?? '') ? null : tooLong('goal', goal, ITEM_LIMITS.goal))
      if (long) return refuse(long)
      const { goal: _goal, ...rest } = was
      let item: Item = { ...rest, title, ...(goal ? { goal } : {}) }
      if (title !== was.title) item = logged(item, actor, 'Renamed', now)
      if (goal !== (was.goal ?? '')) item = logged(item, actor, 'Changed the goal', now)
      return put(title === was.title && goal === (was.goal ?? '') ? was : item, `Changed item ${n}`)
    }
    case 'link': {
      const links = mergedLinks(was.links, change)
      if (!links) return refuse(`an item links to at most ${ITEM_LIMITS.links} sessions and addresses`)
      const added = links.sessions.length + links.urls.length - was.links.sessions.length - was.links.urls.length
      return put(logged({ ...was, links }, actor, `Linked ${[...change.sessions, ...change.urls].join(', ')}`, now), added ? `Linked ${added} to item ${n}` : `Item ${n} links to them already`)
    }
    case 'after': {
      if (change.after === null) {
        if (was.after === undefined) return put(was, `Item ${n} comes after no other`)
        const { after: _after, later: _later, ...rest } = was
        return put(logged(rest, actor, 'Comes after no other item', now), `Item ${n} comes after no other now`)
      }
      if (was.state !== 'planned' && was.state !== 'waiting') return refuse(`item ${n} is under way already; only a planned or waiting item comes after another`)
      const cannot = afterRefusal(items, n, change.after)
      if (cannot) return refuse(cannot)
      if (was.after === change.after) return put(was, `Item ${n} comes after item ${change.after} already`)
      const { later: _later, ...rest } = was
      return put(logged({ ...rest, after: change.after }, actor, `Comes after #${change.after}`, now), `Item ${n} comes after item ${change.after}`)
    }
    case 'reopen': {
      if (actor !== 'person') return refuse('only the person opens an item so; an owner gives oyakata item set <n> --active')
      if (!isClosed(was)) return refuse(`item ${n} is open already`)
      // One no session was on was never begun. If its turn came before, it is not asked about now: they have it in hand.
      const item: Item = {
        ...open(was),
        state: was.links.sessions.length ? 'active' : 'planned',
        ...(change.ownerGone ? { owner: 'person' as const } : {}),
      }
      if (itemTurnCame(items.map((i) => (i.n === n ? item : i)), item)) item.later = true
      const next = items.map((i) => {
        if (i.n === n) return logged(item, actor, 'Opened again', now)
        // Asked about once more when it ends again, unless a session was started for it.
        if (i.after !== n || !i.later || i.links.sessions.length) return i
        const { later: _later, ...rest } = i
        return rest
      })
      return { ok: true, items: next, item: next[index]!, said: `Item ${n} is open again` }
    }
    case 'later': {
      if (actor !== 'person') return refuse('only the person leaves an item for later')
      return put(itemTurnCame(items, was) ? { ...was, later: true } : was, `Item ${n} is left for later`)
    }
    case 'not-done-by': {
      if (actor !== 'person') return refuse('only the person says so')
      return put({ ...was, notDoneBy: [...new Set([...(was.notDoneBy ?? []), ...change.urls])].slice(-ITEM_LIMITS.links) }, `Item ${n} is not done yet`)
    }
    case 'start': {
      const links = mergedLinks(was.links, { sessions: [change.session], urls: [] })
      if (!links) return refuse(`an item links to at most ${ITEM_LIMITS.links} sessions and addresses`)
      const takes = !change.shell && startTakesItem(was, !!change.ownerGone)
      // An open question goes with it: the answer would not reach the session that is gone.
      const item: Item = { ...was, links, ...(takes && was.ask ? { ask: { ...was.ask, by: change.session } } : {}), ...(takes ? { owner: { session: change.session }, fromPerson: true as const } : {}), ...(itemTurnCame(items, was) ? { later: true as const } : {}) }
      return put(logged(item, actor, `Linked ${change.session}`, now), `Started a session for item ${n}`)
    }
    case 'done': {
      const result = change.result?.trim()
      const long = result ? tooLong('result', result, ITEM_LIMITS.result) : null
      if (long) return refuse(long)
      // The session giving the command is at work by doing so: only the others count.
      const self = actor === 'person' ? undefined : actor.session
      const busy = was.links.sessions.filter((s) => s !== self && world.working(s))
      if (busy.length && !change.force && !(change.anyway && actor === 'person')) {
        return refuse(`item ${n} links to a session still at work (${busy.join(', ')}); wait for it, or give --force --reason "<why>"`)
      }
      if (change.force && !oneLine(change.force.reason)) return refuse('--force needs --reason "<why>"')
      // Done by the person themselves, it is no news to them.
      const tell = was.fromPerson && actor !== 'person'
      const item: Item = { ...ended(was), state: 'done', ...(result ? { result } : {}), closedAt: now, ...(tell ? { doneUnseen: true as const } : {}) }
      const what = change.force ? `Done (forced: ${oneLine(change.force.reason)})` : 'Done'
      return put(logged(item, actor, result ? `${what}: ${result}` : what, now), `Item ${n} is done`)
    }
    case 'cancel': {
      const reason = oneLine(change.reason)
      if (!reason) return refuse(`say why with --reason, as in: oyakata item cancel ${n} --reason "Not needed after the redesign"`)
      const long = tooLong('reason', reason, ITEM_LIMITS.result)
      if (long) return refuse(long)
      const item: Item = { ...ended(was), state: 'canceled', result: reason, closedAt: now }
      const canceled = put(logged(item, actor, `Canceled: ${reason}`, now), `Item ${n} is canceled`)
      return actor === 'person' && !change.botRemoved && canceled.ok ? { ...canceled, items: withoutCanceled(canceled.items, was, now) } : canceled
    }
  }
}

const STATE_WORDS: Record<ItemState, string> = {
  'needs-you': 'Needs you',
  active: 'In progress',
  waiting: 'Waiting',
  planned: 'Planned',
  done: 'Done',
  canceled: 'Canceled',
}

/** Open items first by state, then the newest change first; closed ones after them, the latest closed first. */
export function sortItems(items: readonly Item[]): Item[] {
  // Done and canceled are one group: closed.
  const rank = (i: Item) => Math.min(ITEM_STATES.indexOf(i.state), ITEM_STATES.indexOf('done'))
  return [...items].sort((a, b) => rank(a) - rank(b) || (b.closedAt ?? b.updatedAt) - (a.closedAt ?? a.updatedAt))
}

/** `oyakata item list` in words, or as JSON. `ownerName` names an owner for people to read. */
export function itemListText(items: readonly Item[], options: { all: boolean; json: boolean }, ownerName: (owner: ItemOwner) => string): string {
  const shown = sortItems(items.filter((i) => options.all || !isClosed(i)))
  if (options.json) return JSON.stringify(shown, null, 2)
  if (!shown.length) return options.all ? 'No items yet. Add one with oyakata item add "<title>"' : 'No open items (oyakata item list --all shows the closed ones too)'
  return shown
    .map((i) => {
      const before = i.state === 'planned' ? itemBefore(items, i) : undefined
      const extra = i.suggested ? ' — suggested, not taken up' : before ? ` — after #${before.n}` : itemTurnCame(items, i) ? ` — its turn: #${i.after} is closed` : i.state === 'waiting' && i.waitingFor ? ` — waits for ${i.waitingFor.text}` : i.state === 'needs-you' && i.ask ? ` — asks: ${i.ask.question.split('\n')[0]}` : ''
      return `#${i.n}  ${STATE_WORDS[i.state].padEnd(11)}  ${i.title}  (${ownerName(i.owner)})${extra}`
    })
    .join('\n')
}

/** A time as the computer's clock says it, to the minute. */
function localTime(at: number): string {
  const d = new Date(at)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
}

/** `oyakata item show` in words. */
export function itemShowText(item: Item, ownerName: (owner: ItemOwner) => string, sessionName: (id: string) => string): string {
  const lines = [`#${item.n}  ${item.title}`, `State: ${STATE_WORDS[item.state]}`, `Owner: ${ownerName(item.owner)}`]
  if (item.goal) lines.push(`Goal: ${item.goal}`)
  if (item.after !== undefined) lines.push(`After: #${item.after}`)
  if (item.waitingFor) lines.push(`Waits for: ${item.waitingFor.text}${item.waitingFor.until ? ` (look again ${localTime(item.waitingFor.until)})` : ''}`)
  if (item.ask) {
    lines.push(`Question: ${item.ask.question}`)
    item.ask.choices.forEach((c, i) => lines.push(`  ${i + 1}. ${c}${item.ask!.recommended === i ? ' (recommended)' : ''}`))
    if (item.ask.detail) lines.push(`Detail: ${item.ask.detail}`)
  }
  if (item.answer) lines.push(`Answered: ${item.answer.text}`)
  if (item.result) lines.push(`${item.state === 'canceled' ? 'Why' : 'Result'}: ${item.result}`)
  if (item.links.sessions.length) lines.push(`Sessions: ${item.links.sessions.map(sessionName).join(', ')}`)
  if (item.links.urls.length) lines.push(`Links: ${item.links.urls.join(' ')}`)
  lines.push('Log:', ...item.log.slice(-10).map((l) => `  ${localTime(l.at)}  ${l.by === 'person' ? 'person' : sessionName(l.by)}: ${l.what}`))
  return lines.join('\n')
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.slice(0, max) : undefined)
const time = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const strings = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string').slice(0, max) : [])

// The keys of an item this version reads: the others are kept as they were (see unknownKeys). Held to
// the type: one missing fails to compile.
const ITEM_KEY_LIST = ['n', 'title', 'goal', 'state', 'owner', 'after', 'later', 'notDoneBy', 'waitingFor', 'ask', 'answer', 'result', 'links', 'log', 'createdAt', 'updatedAt', 'closedAt', 'fromPerson', 'doneUnseen', 'suggested', 'owed', 'moved'] as const satisfies readonly (keyof Item)[]
const everyItemKey: Exclude<keyof Item, (typeof ITEM_KEY_LIST)[number]> extends never ? true : never = true
void everyItemKey
const ITEM_KEYS: ReadonlySet<string> = new Set(ITEM_KEY_LIST)

/** An item as saved, checked; null when it is not one. */
export function parseItem(value: unknown): Item | null {
  if (!isRecord(value)) return null
  const n = value.n
  const title = text(value.title, ITEM_LIMITS.title)
  const state = value.state as ItemState
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || !title || !ITEM_STATES.includes(state)) return null
  const o = value.owner
  const owner: ItemOwner | null =
    o === 'person' ? 'person' : isRecord(o) && typeof o.bot === 'string' && o.bot ? { bot: o.bot } : isRecord(o) && typeof o.session === 'string' && o.session ? { session: o.session } : null
  const createdAt = time(value.createdAt)
  if (!owner || createdAt === undefined) return null
  const links = isRecord(value.links) ? value.links : {}
  const item: Item = {
    // What a newer version saved that this one does not know is kept, for going back to it.
    ...unknownKeys(value, ITEM_KEYS),
    n,
    title,
    state,
    owner,
    links: { sessions: strings(links.sessions, ITEM_LIMITS.links), urls: strings(links.urls, ITEM_LIMITS.links) },
    log: (Array.isArray(value.log) ? value.log : []).flatMap((l) => {
      if (!isRecord(l) || time(l.at) === undefined || typeof l.by !== 'string' || typeof l.what !== 'string') return []
      return [{ at: l.at as number, by: l.by, what: l.what.slice(0, 1000) }]
    }).slice(-ITEM_LIMITS.log),
    createdAt,
    updatedAt: time(value.updatedAt) ?? createdAt,
  }
  const goal = text(value.goal, ITEM_LIMITS.goal)
  if (goal) item.goal = goal
  if (typeof value.after === 'number' && Number.isInteger(value.after) && value.after >= 1 && value.after !== n) item.after = value.after
  if (value.later === true && item.after !== undefined) item.later = true
  const notDoneBy = strings(value.notDoneBy, ITEM_LIMITS.links)
  if (notDoneBy.length) item.notDoneBy = notDoneBy
  const result = text(value.result, ITEM_LIMITS.result)
  if (result) item.result = result
  const closedAt = time(value.closedAt)
  if (closedAt !== undefined && isClosed(item)) item.closedAt = closedAt
  if (value.fromPerson === true) item.fromPerson = true
  if (value.doneUnseen === true && state === 'done') item.doneUnseen = true
  if (isRecord(value.suggested)) {
    const why = text(value.suggested.why, ITEM_LIMITS.goal)
    const ask = text(value.suggested.ask, ITEM_LIMITS.goal)
    if (why && ask && !isClosed(item)) item.suggested = { why, ask }
  }
  const owed = time(value.owed)
  if (owed !== undefined && !isClosed(item)) item.owed = owed
  if (value.moved === true && item.owed !== undefined) item.moved = true
  if (state === 'waiting' && isRecord(value.waitingFor)) {
    const w = text(value.waitingFor.text, ITEM_LIMITS.waiting)
    if (w) item.waitingFor = { text: w, ...(time(value.waitingFor.until) !== undefined ? { until: time(value.waitingFor.until) } : {}) }
  }
  if (state === 'needs-you') {
    const a = isRecord(value.ask) ? value.ask : null
    const question = a && text(a.question, ITEM_LIMITS.question)
    const choices = a ? strings(a.choices, ITEM_LIMITS.choicesMax).map((c) => c.slice(0, ITEM_LIMITS.choice)) : []
    if (!a || !question || choices.length < ITEM_LIMITS.choicesMin || typeof a.by !== 'string' || time(a.at) === undefined) item.state = 'active'
    else {
      const recommended = typeof a.recommended === 'number' && a.recommended >= 0 && a.recommended < choices.length ? a.recommended : undefined
      const detail = text(a.detail, ITEM_LIMITS.detail)
      item.ask = { question, choices, ...(recommended !== undefined ? { recommended } : {}), ...(detail ? { detail } : {}), by: a.by, at: a.at as number }
    }
  }
  if (isRecord(value.answer)) {
    const answer = text(value.answer.text, 2000)
    const at = time(value.answer.at)
    if (answer && at !== undefined) item.answer = { text: answer, at }
  }
  return item
}

/** The items whose question waits for the person, the longest waiting first. */
export function itemAsks(items: readonly Item[]): (Item & { ask: ItemAsk })[] {
  return items.filter((i): i is Item & { ask: ItemAsk } => i.state === 'needs-you' && !!i.ask).sort((a, b) => a.ask.at - b.ask.at)
}

/** How many of the items done for the person "Your turn" lists at once; the rest follow as these are read. */
export const ITEM_DONE_SHOWN = 20

/**
 * The closed items to move out of the list, past the `kept` latest closed: never one done for the
 * person and not yet seen, which stays until they see it.
 */
export function itemsToMoveAside(items: readonly Item[], kept: number): Item[] {
  const closed = items.filter((i) => isClosed(i) && !i.doneUnseen).sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0))
  return closed.slice(kept)
}

/** The items done for the person and not yet seen by them, the first done first. */
export function itemsDoneUnseen(items: readonly Item[]): Item[] {
  return items.filter((i) => i.state === 'done' && i.doneUnseen).sort((a, b) => (a.closedAt ?? a.updatedAt) - (b.closedAt ?? b.updatedAt))
}

/** An answer as the window sends it: a choice's number or words of the person's own; null when it is neither. */
export function parseItemAnswer(value: unknown): { choice: number } | { text: string } | null {
  if (!isRecord(value)) return null
  if (typeof value.choice === 'number' && Number.isInteger(value.choice) && value.choice >= 0 && value.choice < ITEM_LIMITS.choicesMax) return { choice: value.choice }
  if (typeof value.text === 'string' && value.text.trim() && value.text.length <= 2000) return { text: value.text }
  return null
}

/** The message that gives the person's answer to the session that asked. */
export function itemAnswerMessage(item: Pick<Item, 'n' | 'title'>, question: string, answer: string): string {
  return `The person answered your question on item ${item.n} (${item.title}).\nQuestion: ${question}\nAnswer: ${answer}`
}

/** What a reply to an item's question quotes: the item and what it asks. */
export function itemQuestionExcerpt(item: Pick<Item, 'n' | 'title'>, question: string): string {
  return replyExcerpt(`#${item.n} ${item.title}\n${question}`)
}

/** An answer's message (see itemAnswerMessage) read back, for the chat to show it as a reply; null for any other. */
export function parseItemAnswerMessage(sent: string): { excerpt: string; answer: string } | null {
  const found = /^The person answered your question on item (\d+) \((.*)\)\.\nQuestion: ([\s\S]*?)\nAnswer: ([\s\S]*)$/.exec(sent.replace(/\r\n?/g, '\n'))
  if (!found) return null
  const [, n, title, question, answer] = found
  return { excerpt: itemQuestionExcerpt({ n: Number(n), title: title! }, question!), answer: answer! }
}
