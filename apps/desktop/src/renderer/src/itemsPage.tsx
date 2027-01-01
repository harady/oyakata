// The items' page, a tab like the scheduled tasks' page: every item in groups by state (the ones
// that need the person first), filtered by the bot that owns them. An item opens to its goal, its
// question (answered there, with the same part as in Your turn), its answer, its links and its log.
// The person adds items here, says which one an item comes after, and marks one done.
// Beside them, the open pull requests of every repository (see itemsPullRequests.tsx).

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { isClosed, itemBefore, ITEM_LIMITS, itemsToFollow, itemTurnCame, sortItems, type Bot, type Item, type ItemAsk, type ItemOwner, type Session } from '@oyakata/core'
import { PlusIcon } from './badges'
import { dateLocale, t } from './i18n'
import { cancelItem, finishItem, useItems } from './items'
import { itemLogLines } from './ownWords'
import { ItemAnswer } from './itemAnswer'
import { narrowPullRequests, PullRequestGroups, useOverview, type PullRequestsPageProps } from './itemsPullRequests'
import { answerOnComputer } from './yourTurn'

type Group = { key: string; label: string; open: boolean; has: (item: Item) => boolean }

/** The groups, in order; all but the last open at first. A bot's suggestions come first, apart from the planned items, until taken up. */
const GROUPS: Group[] = [
  { key: 'suggested', label: 'Suggested', open: true, has: (i) => !!i.suggested && i.state === 'planned' },
  { key: 'needs-you', label: 'Your turn', open: true, has: (i) => i.state === 'needs-you' },
  { key: 'active', label: 'In progress', open: true, has: (i) => i.state === 'active' },
  { key: 'waiting', label: 'Waiting', open: true, has: (i) => i.state === 'waiting' },
  { key: 'planned', label: 'Planned', open: true, has: (i) => i.state === 'planned' && !i.suggested },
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
  return when.toDateString() === new Date().toDateString() ? when.toLocaleTimeString(dateLocale()) : when.toLocaleString(dateLocale())
}

/** Which of the two was last shown; kept for the page shown again. */
let lastView: 'items' | 'pull-requests' | undefined
const viewWatchers = new Set<() => void>()
const watchView = (changed: () => void) => {
  viewWatchers.add(changed)
  return () => void viewWatchers.delete(changed)
}
function setView(next: 'items' | 'pull-requests') {
  lastView = next
  for (const changed of viewWatchers) changed()
}

/** The page is to show the pull requests of the repository this folder is in, all of them. */
export function showPullRequests(folder: string): void {
  narrowPullRequests({ folder, who: '', query: '' })
  setView('pull-requests')
}

/** What is typed in an item being added; kept while another tab is shown. Undefined: none is being added. */
let typedItem: { title: string; goal: string; after: string } | undefined

/** What is in an item's Edit… form while it is open. */
type TypedEdit = {
  /** The item as the form was opened: only what differs from it is saved. */
  initial: Item
  title: string
  goal: string
  /** Where the keyboard was last in the form. */
  at?: { field: 'title' | 'goal'; start: number; end: number }
}
/** By item number; kept while a row is made again in another group, or another tab is shown. */
const typedEdits = new Map<number, TypedEdit>()
const editWatchers = new Set<() => void>()
const watchEdits = (changed: () => void) => {
  editWatchers.add(changed)
  return () => void editWatchers.delete(changed)
}
/** Opens or closes the form of item n. */
function setTypedEdit(n: number, typed?: TypedEdit) {
  if (typed) typedEdits.set(n, typed)
  else typedEdits.delete(n)
  for (const changed of editWatchers) changed()
}
const untouched = (typed: TypedEdit) => typed.title === typed.initial.title && typed.goal === (typed.initial.goal ?? '')

const notSaved = () => ({ ok: false as const, error: 'It could not be saved.' })

export function ItemsPage(props: {
  sessions: readonly Session[]
  pullRequests: PullRequestsPageProps
  onOpenSession: (sessionId: string) => void
  onOpenAsk: (sessionId: string, item: Item & { ask: ItemAsk }) => void
  /** Opens the New session page for an item: its title and goal as the first message, started by the person. */
  onStartSession: (item: Item) => void
}) {
  const items = useItems()
  const bots = useBots()
  const [bot, setBot] = useState<string>('')
  // One being changed when another tab was shown is open again.
  const [opened, setOpened] = useState<number | null>(() => typedEdits.keys().next().value ?? null)
  const [adding, setAdding] = useState(!!typedItem)
  const addButton = useRef<HTMLButtonElement>(null)
  const added = useRef<number | null>(null)
  // One just added is shown: its group unfolded, and it in view with the keyboard on it.
  useEffect(() => {
    const row = added.current === null ? null : document.getElementById(`item-${added.current}`)
    if (!row) return
    added.current = null
    row.closest('details')?.setAttribute('open', '')
    row.scrollIntoView({ block: 'nearest' })
    row.querySelector<HTMLElement>('.items-pick')?.focus()
  })
  // One canceled, done, opened again or decided with the keyboard takes its button away, and may go to another group:
  // the keyboard stays on its row, or on the heading of the group that is folded over it.
  const changed = useRef<number | null>(null)
  const keepKeys = () => {
    const row = changed.current === null ? null : document.getElementById(`item-${changed.current}`)
    if (!row || (document.activeElement?.closest('.items-actions') && row.contains(document.activeElement))) return
    changed.current = null
    // Moved on by the person meanwhile.
    if (document.activeElement !== document.body) return
    const folded = row.closest('details:not([open])')
    ;(folded ? folded.querySelector('summary') : row.querySelector<HTMLElement>('.items-pick'))?.focus()
  }
  useEffect(keepKeys)
  const chosenView = useSyncExternalStore(watchView, () => lastView)
  const view = chosenView ?? (items.length === 0 && props.pullRequests.known ? 'pull-requests' : 'items')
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
          <button type="button" role="radio" aria-checked={view === 'items'} className={view === 'items' ? 'on' : ''} onClick={() => setView('items')}>
            {t('Items')}{openItems > 0 && <span className="items-count">{openItems}</span>}
          </button>
          <button type="button" role="radio" aria-checked={view === 'pull-requests'} className={view === 'pull-requests' ? 'on' : ''} onClick={() => setView('pull-requests')}>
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
        {view === 'items' && <button ref={addButton} type="button" className="mini items-again" aria-expanded={adding} onClick={() => {
          // Stays on the items, also once a pull request is found while one is typed.
          setView('items')
          setAdding(true)
        }}><PlusIcon /> {t('Add item')}</button>}
      </div>
      {view === 'items' && adding && (
        <AddItem items={items} onClose={(n) => {
          typedItem = undefined
          setAdding(false)
          if (n === undefined) return addButton.current?.focus()
          added.current = n
          setBot('')
        }} />
      )}
      {view === 'pull-requests' ? (
        <PullRequestGroups {...props.pullRequests} overview={overview} sessions={props.sessions} onOpenSession={props.onOpenSession} />
      ) : shown.length === 0 ? (
        <p className="items-empty">{t('No items yet. Add one here. An agent also adds work you care about here, with the oyakata item command, and asks you about it in Your turn.')}</p>
      ) : (
        GROUPS.map((group) => {
          const inGroup = shown.filter(group.has)
          // By number, not by what changed last: one that comes after another is read below it.
          if (group.key === 'planned') inGroup.sort((a, b) => a.n - b.n)
          if (!inGroup.length) return null
          return (
            <details key={group.key} className="items-group" open={group.open}>
              <summary>
                {t(group.label)} <span className="items-count">{inGroup.length}</span>
              </summary>
              {group.key === 'suggested' && inGroup.length > 1 && <DismissAll items={inGroup} />}
              <ul>
                {inGroup.map((item) => (
                  <ItemRow key={item.n} item={item} items={items} open={opened === item.n} onToggle={() => setOpened(opened === item.n ? null : item.n)}
                    onChanged={() => {
                      changed.current = item.n
                      keepKeys()
                    }}
                    ownerName={ownerName} byName={byName} bots={bots} sessions={props.sessions} onOpenSession={props.onOpenSession} onOpenAsk={props.onOpenAsk} onStartSession={props.onStartSession} />
                ))}
              </ul>
            </details>
          )
        })
      )}
    </div>
  )
}

/** Passes on every suggestion shown, after asking. One that arrives meanwhile is left. */
function DismissAll(props: { items: readonly Item[] }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dismiss = async () => {
    const numbers = props.items.map((i) => i.n)
    if (busy || !confirm(t('Dismiss all {n} suggestions?', { n: numbers.length }))) return
    setBusy(true)
    setError('')
    for (const n of numbers) {
      const done = await window.oyakata.dismissItem(n).catch(() => ({ ok: false as const, error: 'It could not be saved.' }))
      // One taken up meanwhile is no longer a suggestion, and stays.
      if (!done.ok && done.error !== 'It is no longer a suggestion.') {
        setError(t(done.error))
        break
      }
    }
    setBusy(false)
  }
  return (
    <div className="items-actions">
      {error && <p role="alert" className="create-bot-error">{error}</p>}
      <button type="button" className="mini" aria-disabled={busy} onClick={() => void dismiss()}>{t('Dismiss all')}</button>
    </div>
  )
}

/** Which item comes before: one at most, or none. */
function AfterSelect(props: { items: readonly Item[]; n: number; value: string; disabled?: boolean; onChange: (value: string) => void }) {
  return (
    <select aria-label={t('Comes after')} value={props.value} disabled={props.disabled} onChange={(e) => props.onChange(e.target.value)}>
      <option value="">{t('None')}</option>
      {itemsToFollow(props.items, props.n).map((i) => <option key={i.n} value={i.n}>#{i.n} {i.title}</option>)}
    </select>
  )
}

/** The form that adds an item of the person's own: a title, and if they like, more about it and what it comes after. */
function AddItem(props: { items: readonly Item[]; onClose: (added?: number) => void }) {
  const [typed, setTyped] = useState(typedItem ?? { title: '', goal: '', after: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const change = (to: Partial<typeof typed>) => {
    typedItem = { ...typed, ...to }
    setTyped(typedItem)
  }
  useEffect(() => {
    typedItem ??= typed
  }, [])
  const others = itemsToFollow(props.items, 0)
  // One chosen that was closed meanwhile is chosen no more.
  const after = others.some((i) => String(i.n) === typed.after) ? typed.after : ''
  const long = typed.title.trim().length > ITEM_LIMITS.title ? t('The title is longer than {n} characters.', { n: ITEM_LIMITS.title })
    : typed.goal.trim().length > ITEM_LIMITS.goal ? t('The details are longer than {n} characters.', { n: ITEM_LIMITS.goal }) : ''
  const add = async () => {
    if (busy || long || !typed.title.trim()) return
    setBusy(true)
    setError('')
    const done = await window.oyakata.addItem(typed.title, typed.goal, after ? Number(after) : null).catch(notSaved)
    setBusy(false)
    if (done.ok) props.onClose(done.n)
    else setError(t(done.error))
  }
  return (
    <form className="items-add" aria-label={t('Add item')} onSubmit={(e) => {
      e.preventDefault()
      void add()
    }} onKeyDown={(e) => {
      if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
      e.stopPropagation()
      props.onClose()
    }}>
      <input autoFocus aria-label={t('Title')} placeholder={t('Title')} value={typed.title} onChange={(e) => change({ title: e.target.value })} />
      <textarea rows={2} aria-label={t('Details (optional)')} placeholder={t('Details (optional)')} value={typed.goal} onChange={(e) => change({ goal: e.target.value })} />
      <div className="items-add-foot">
        {others.length > 0 && (
          <label><span className="items-label">{t('Comes after')}</span><AfterSelect items={props.items} n={0} value={after} onChange={(value) => change({ after: value })} /></label>
        )}
        <button type="button" className="mini" onClick={() => props.onClose()}>{t('Cancel')}</button>
        <button type="submit" className="primary" disabled={busy || !!long || !typed.title.trim()}>{t('Add')}</button>
      </div>
      {(long || error) && <p role="alert" className="create-bot-error">{long || error}</p>}
    </form>
  )
}

/** An item's title and details, to correct them. A closed one is not saved, but keeps what was typed. */
function EditItem(props: { item: Item; onClose: () => void }) {
  const n = props.item.n
  // Made again, with what was typed, after the row was: then it does not take the keyboard from elsewhere.
  const [typed] = useState(() => typedEdits.get(n)!)
  const [again] = useState(() => !untouched(typed) || !!typed.at)
  // Compare with the form as opened: the item itself can change in another window.
  const { initial } = typed
  const [title, setTitle] = useState(typed.title)
  const [goal, setGoal] = useState(typed.goal)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const titleField = useRef<HTMLInputElement>(null)
  const goalField = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const at = again ? typed.at : undefined
    if (!at || document.activeElement !== document.body) return
    const field = at.field === 'title' ? titleField.current : goalField.current
    field?.focus()
    field?.setSelectionRange(at.start, at.end)
  }, [])
  const keep = (field: 'title' | 'goal', el: HTMLInputElement | HTMLTextAreaElement) => {
    const now = typedEdits.get(n)
    if (now) typedEdits.set(n, { ...now, [field]: el.value, at: { field, start: el.selectionStart ?? 0, end: el.selectionEnd ?? 0 } })
  }
  const closed = isClosed(props.item)
  const changedTitle = title.trim() !== initial.title
  const changedGoal = goal.trim() !== (initial.goal ?? '')
  const long = changedTitle && title.trim().length > ITEM_LIMITS.title ? t('The title is longer than {n} characters.', { n: ITEM_LIMITS.title })
    : changedGoal && goal.trim().length > ITEM_LIMITS.goal ? t('The details are longer than {n} characters.', { n: ITEM_LIMITS.goal }) : ''
  const save = async () => {
    if (busy || closed || long || !title.trim()) return
    setBusy(true)
    setError('')
    const done = await window.oyakata.editItem(initial.n, changedTitle ? title : undefined, changedGoal ? goal : undefined).catch(notSaved)
    setBusy(false)
    if (done.ok) props.onClose()
    else setError(t(done.error))
  }
  return (
    <form className="items-add" aria-label={t('Edit…')} onSubmit={(e) => {
      e.preventDefault()
      void save()
    }} onKeyDown={(e) => {
      if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
      e.stopPropagation()
      props.onClose()
    }}>
      <input ref={titleField} autoFocus={!again} aria-label={t('Title')} placeholder={t('Title')} value={title} onFocus={(e) => e.currentTarget.select()} onSelect={(e) => keep('title', e.currentTarget)}
        onChange={(e) => {
          keep('title', e.currentTarget)
          setTitle(e.target.value)
        }} />
      <textarea ref={goalField} rows={2} aria-label={t('Details (optional)')} placeholder={t('Details (optional)')} value={goal} onSelect={(e) => keep('goal', e.currentTarget)}
        onChange={(e) => {
          keep('goal', e.currentTarget)
          setGoal(e.target.value)
        }} />
      <div className="items-add-foot">
        <button type="button" className="mini" onClick={props.onClose}>{t('Cancel')}</button>
        <button type="submit" className="primary" disabled={busy || closed || !!long || !title.trim()}>{t('Save')}</button>
      </div>
      {(long || error) && <p role="alert" className="create-bot-error">{long || error}</p>}
    </form>
  )
}

function ItemRow(props: {
  item: Item
  items: readonly Item[]
  open: boolean
  onToggle: () => void
  /** Canceled, marked done, opened again or decided, with the keyboard. */
  onChanged: () => void
  ownerName: (owner: ItemOwner) => string
  byName: (by: string) => string
  bots: readonly Bot[]
  sessions: readonly Session[]
  onOpenSession: (sessionId: string) => void
  onOpenAsk: (sessionId: string, item: Item & { ask: ItemAsk }) => void
  onStartSession: (item: Item) => void
}) {
  const { item } = props
  const full = item.links.sessions.length + item.links.urls.length >= ITEM_LIMITS.links
  const sessionTitle = (id: string) => props.sessions.find((s) => s.id === id)?.title
  const asker = item.ask ? props.sessions.find((s) => s.id === item.ask!.by) : undefined
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const typed = useSyncExternalStore(watchEdits, () => typedEdits.get(item.n))
  // Closed with nothing typed, the form has nothing to keep.
  const editing = !!typed && (!isClosed(item) || !untouched(typed))
  const row = useRef<HTMLLIElement>(null)
  // The group it is made in, with a form open, may be folded.
  useEffect(() => {
    if (typedEdits.has(item.n)) row.current?.closest('details')?.setAttribute('open', '')
  }, [])
  useEffect(() => {
    if (typed && !editing) setTypedEdit(item.n)
  }, [typed, editing])
  const editButton = useRef<HTMLButtonElement>(null)
  // Closed by hand, the keyboard goes back to its button.
  const wasEditing = useRef(false)
  useEffect(() => {
    if (wasEditing.current && !editing && document.activeElement === document.body) editButton.current?.focus()
    wasEditing.current = editing
  }, [editing])
  const decide = async (by: { detail: number }, take: boolean) => {
    if (busy) return
    setBusy(true)
    setError('')
    const done = await (take ? window.oyakata.takeItem(item.n) : window.oyakata.dismissItem(item.n)).catch(() => ({ ok: false as const, error: 'It could not be saved.' }))
    setBusy(false)
    if (!done.ok) setError(t(done.error))
    else if (by.detail === 0) props.onChanged()
  }
  const owner = item.owner === 'person' ? 'person' : 'bot' in item.owner ? item.owner.bot : ''
  const move = async (to: string) => {
    if (busy || to === owner) return
    setBusy(true)
    setError('')
    let done: Awaited<ReturnType<typeof window.oyakata.assignItem>> = await window.oyakata.assignItem(item.n, to).catch(notSaved)
    if (!done.ok && done.busy !== undefined) {
      const name = done.busy || props.ownerName(item.owner)
      done = confirm(t('{name} is at work now and may still be on this item. Move it anyway?', { name }))
        ? await window.oyakata.assignItem(item.n, to, true).catch(notSaved)
        : { ok: true }
    }
    setBusy(false)
    if (!done.ok) setError(t(done.error))
  }
  const before = item.state === 'planned' ? itemBefore(props.items, item) : undefined
  const comeAfter = async (after: string) => {
    if (busy) return
    setBusy(true)
    setError('')
    const done = await window.oyakata.setItemAfter(item.n, after ? Number(after) : null).catch(notSaved)
    setBusy(false)
    if (!done.ok) setError(t(done.error))
  }
  // `by`: the press of its button. The keyboard's has no clicks counted; after the mouse the page stays where it is.
  const change = async (by: { detail: number }, how: () => Promise<string | null | undefined>) => {
    if (busy) return
    setBusy(true)
    setError('')
    const why = await how()
    setBusy(false)
    if (why) setError(t(why))
    if (why === null && by.detail === 0) props.onChanged()
  }
  const passedOn = item.state === 'canceled' && item.log.at(-1)?.what === 'Canceled: Dismissed'
  const result = item.state === 'canceled' && item.result === 'the bot was removed' ? t('the bot was removed') : item.result
  const byPerson = item.state === 'canceled' && item.result === 'the person canceled it'
  const reopen = () => window.oyakata.reopenItem(item.n).catch(notSaved).then((opened) => (opened.ok ? null : opened.error))
  // What the row says after its title: the question, or what it waits for, or how it ended.
  const said = item.ask?.question ?? item.suggested?.why ?? (item.waitingFor ? t('Waits for {what}', { what: item.waitingFor.text }) : passedOn ? t('Passed on') : byPerson ? t('Canceled') : result) ?? (before && t('After #{n}', { n: before.n }))
  return (
    <li ref={row} id={`item-${item.n}`} className={`items-row ${props.open ? 'open' : ''}`}>
      <button type="button" className="items-pick" aria-expanded={props.open} onClick={props.onToggle}>
        <span className="item-mark" aria-hidden>#{item.n}</span>
        <span className="items-title">{item.title}</span>
        {itemTurnCame(props.items, item) && <span className="items-ready">{t('Ready to start')}</span>}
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
                <button type="button" className="mini" aria-disabled={busy} onClick={(e) => void decide(e, false)}>{t('Not this one')}</button>
                <button type="button" className="primary" aria-disabled={busy} onClick={(e) => void decide(e, true)}>{t('Do it')}</button>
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
          {item.state === 'planned' && !item.suggested && (before || itemsToFollow(props.items, item.n).length > 0) && (
            <p>
              <span className="items-label">{t('Comes after')}</span>
              <AfterSelect items={props.items} n={item.n} value={before ? String(before.n) : ''} disabled={busy} onChange={(after) => void comeAfter(after)} />
            </p>
          )}
          {!item.suggested && error && <p role="alert" className="create-bot-error">{error}</p>}
          {editing
            ? <EditItem item={item} onClose={() => setTypedEdit(item.n)} />
            : item.goal && <p><span className="items-label">{t('Goal')}</span> {item.goal}</p>}
          {item.waitingFor?.until !== undefined && <p><span className="items-label">{t('Until')}</span> {timeText(item.waitingFor.until)}</p>}
          {item.ask && (
            <ItemAnswer key={item.ask.at} item={{ n: item.n, ask: item.ask }} askerGone={!asker} answer={(given) => answerOnComputer(item.n, item.ask!.at, asker, given)} onAnswering={() => {}} onSettled={() => {}} />
          )}
          {item.answer && (
            <p><span className="items-label">{t('Your answer')}</span> {item.answer.text} <span className="items-at">{timeText(item.answer.at)}</span></p>
          )}
          {item.result && !byPerson && <p><span className="items-label">{t(item.state === 'canceled' ? 'Why' : 'Result')}</span> {passedOn ? t('Passed on') : result}</p>}
          {(item.links.sessions.length > 0 || item.links.urls.length > 0) && (
            <div className="items-links">
              {item.links.sessions.map((id) => {
                const title = sessionTitle(id)
                return title ? <button key={id} type="button" className="mini" onClick={() => props.onOpenSession(id)}>{title}</button> : null
              })}
              {item.links.urls.map((url) => <a key={url} href={url} target="_blank" rel="noreferrer">{url}</a>)}
            </div>
          )}
          {/* A suggestion is taken up first, with its own buttons above. Not while the item is being
              changed: the form's Cancel would sit right above Cancel item. */}
          {!isClosed(item) && !item.suggested && !editing && (
            <div className="items-actions">
              {item.ask && asker && <button type="button" className="mini" onClick={() => props.onOpenAsk(asker.id, { ...item, ask: item.ask! })}>{t('Open')}</button>}
              <button ref={editButton} type="button" className="mini" onClick={() => setTypedEdit(item.n, { initial: item, title: item.title, goal: item.goal ?? '' })}>{t('Edit…')}</button>
              <button type="button" className="mini" aria-disabled={busy} onClick={(e) => void change(e, () => cancelItem(item.n))}>{t('Cancel item')}</button>
              <button type="button" className="mini" aria-disabled={busy} onClick={(e) => void change(e, () => finishItem(item.n))}>{t('Mark as done')}</button>
              <button type="button" className="mini" disabled={full} title={full ? t('This item has as many links as it can hold.') : undefined} onClick={() => props.onStartSession(item)}>{t('Start session')}</button>
            </div>
          )}
          {isClosed(item) && !passedOn && (
            <div className="items-actions">
              <button type="button" className="mini" aria-disabled={busy} onClick={(e) => void change(e, reopen)}>{t('Open again')}</button>
            </div>
          )}
          <ol className="items-log" aria-label={t('Log')}>
            {itemLogLines(item.log, t).map((entry, i) => (
              <li key={i}><span className="items-at">{timeText(entry.at)}</span> {props.byName(entry.by)}: {entry.what}</li>
            ))}
          </ol>
        </div>
      )}
    </li>
  )
}
