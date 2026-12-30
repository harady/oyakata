// The app's state is the main process's, and each window shows it (see apps/desktop's
// main/index.ts). A window sends what it changed, not the whole state: the change as a patch,
// which the main process applies to its state in the order the patches come, and passes on to
// the other windows. Two windows changing it at once (a person in one, an agent's report in the
// other) then both keep what they changed, unless they changed the very same field.
//
// A patch is made by comparing the state before and after (diffState), so the code that changes
// the state stays as it is. Its two lists, the sessions and the workbenches, are compared item by
// item (by id) and field by field, and so are the settings; anything else is a field of the state, set whole.

/** The lists of the state whose items have ids and are patched one by one. */
const LISTS = ['sessions', 'workbenches', 'diffNotes', 'browserPages', 'pageNotes', 'farConversations', 'archivedWorkbenches'] as const
type ListName = (typeof LISTS)[number]
/** Those a state always has, also when empty; any other is not there when it has no items. */
const ALWAYS: readonly ListName[] = ['sessions', 'workbenches']

/** Settings that are read together: when one changes, all of them are sent as they are now. */
const TOGETHER: readonly (readonly string[])[] = [['trustedFolders', 'trustedPlaces']]

/** What changed in an object's fields: those set (whole), and those taken away. */
interface FieldsPatch {
  set?: Record<string, unknown>
  unset?: string[]
}

/** What changed in one of the state's lists. */
export interface ListPatch {
  /** Items added, whole. */
  add?: Record<string, unknown>[]
  /** Items changed: the fields set (whole), and the fields taken away. */
  change?: ({ id: string } & FieldsPatch)[]
  /** The ids of items taken away. */
  remove?: string[]
  /** The ids in their new order, when the order changed (not only by adding at the end). */
  order?: string[]
}

/** What changed in the state. */
export interface StatePatch {
  /** Fields of the state set, each whole (the lists aside). */
  set?: Record<string, unknown>
  /** Fields of the state taken away. */
  unset?: string[]
  /** The settings changed, each whole. Settings where there were none are in `set`. */
  settings?: FieldsPatch
  sessions?: ListPatch
  workbenches?: ListPatch
  diffNotes?: ListPatch
  browserPages?: ListPatch
  pageNotes?: ListPatch
  farConversations?: ListPatch
  archivedWorkbenches?: ListPatch
}

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const isList = (name: string): name is ListName => (LISTS as readonly string[]).includes(name)

/** The same value: the same object, or one that reads the same (a copy from another window). */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  return JSON.stringify(a) === JSON.stringify(b)
}

function idOf(item: unknown): string | null {
  return isObj(item) && typeof item.id === 'string' ? item.id : null
}

function diffFields(was: Obj, now: Obj): FieldsPatch | null {
  const set: Obj = {}
  for (const [k, v] of Object.entries(now)) if (!(k in was) || !same(was[k], v)) set[k] = v
  const unset = Object.keys(was).filter((k) => !(k in now))
  if (!Object.keys(set).length && !unset.length) return null
  return { ...(Object.keys(set).length ? { set } : {}), ...(unset.length ? { unset } : {}) }
}

function diffSettings(was: Obj, now: Obj): FieldsPatch | null {
  const patch = diffFields(was, now)
  if (!patch) return null
  const set = { ...patch.set }
  const unset = new Set(patch.unset)
  for (const names of TOGETHER) {
    if (!names.some((name) => name in set || unset.has(name))) continue
    // Taken away also where this one never had it: another window may have set it meanwhile.
    for (const name of names) if (name in now) set[name] = now[name]
    else unset.add(name)
  }
  return { ...(Object.keys(set).length ? { set } : {}), ...(unset.size ? { unset: [...unset] } : {}) }
}

function applyFields(to: Obj, patch: FieldsPatch): Obj {
  const next: Obj = { ...to, ...(patch.set ?? {}) }
  for (const k of patch.unset ?? []) delete next[k]
  return next
}

function diffList(from: unknown, to: unknown): ListPatch | null {
  const before = Array.isArray(from) ? from.filter(isObj) : []
  const after = Array.isArray(to) ? to.filter(isObj) : []
  const old = new Map<string, Obj>()
  for (const item of before) {
    const id = idOf(item)
    if (id) old.set(id, item)
  }
  const now = new Set(after.map(idOf).filter((id): id is string => id !== null))
  const patch: ListPatch = {}
  const remove = [...old.keys()].filter((id) => !now.has(id))
  if (remove.length) patch.remove = remove
  const add: Obj[] = []
  const change: NonNullable<ListPatch['change']> = []
  for (const item of after) {
    const id = idOf(item)
    if (!id) continue
    const was = old.get(id)
    if (!was) {
      add.push(item)
      continue
    }
    if (was === item) continue
    const fields = diffFields(was, item)
    if (fields) change.push({ id, ...fields })
  }
  if (add.length) patch.add = add
  if (change.length) patch.change = change
  // Adding puts an item at the end: the order is told only when that is not where they are.
  const ids = after.map(idOf).filter((id): id is string => id !== null)
  const kept = before.map(idOf).filter((id): id is string => id !== null && now.has(id))
  const expected = [...kept, ...add.map(idOf).filter((id): id is string => id !== null)]
  if (expected.join('\n') !== ids.join('\n')) patch.order = ids
  return Object.keys(patch).length ? patch : null
}

/** What changed from one state to the other; null when nothing did. */
export function diffState(from: unknown, to: unknown): StatePatch | null {
  const a = isObj(from) ? from : {}
  const b = isObj(to) ? to : {}
  const patch: StatePatch = {}
  const set: Obj = {}
  const unset: string[] = []
  for (const [k, v] of Object.entries(b)) {
    if (isList(k)) {
      const list = diffList(a[k], v)
      if (list) patch[k] = list
    } else if (k === 'settings' && isObj(a[k]) && isObj(v)) {
      const fields = diffSettings(a[k], v)
      if (fields) patch.settings = fields
    } else if (!(k in a) || !same(a[k], v)) set[k] = v
  }
  for (const k of Object.keys(a)) {
    if (k in b) continue
    if (!isList(k) || !Array.isArray(a[k])) {
      unset.push(k)
      continue
    }
    // A list goes with its last item: told by the items taken away, so that one another window
    // added meanwhile stays.
    const list = diffList(a[k], [])
    if (list) patch[k] = list
  }
  if (Object.keys(set).length) patch.set = set
  if (unset.length) patch.unset = unset
  return Object.keys(patch).length ? patch : null
}

function applyList(list: unknown, patch: ListPatch): Obj[] {
  let items = Array.isArray(list) ? list.filter(isObj) : []
  if (patch.remove?.length) {
    const gone = new Set(patch.remove)
    items = items.filter((item) => !gone.has(idOf(item) ?? ''))
  }
  if (patch.change?.length) {
    const changes = new Map(patch.change.map((c) => [c.id, c]))
    // An item another window took away meanwhile stays away.
    items = items.map((item) => {
      const c = changes.get(idOf(item) ?? '')
      return c ? applyFields(item, c) : item
    })
  }
  for (const added of patch.add ?? []) {
    const id = idOf(added)
    if (!id) continue
    // Added already (the same patch applied again): the one added now stands.
    const at = items.findIndex((item) => idOf(item) === id)
    if (at >= 0) items = items.map((item, i) => (i === at ? added : item))
    else items = [...items, added]
  }
  const order = patch.order
  if (order) {
    // Items the order does not name (added meanwhile by another window) keep their place after them.
    const place = new Map(order.map((id, i) => [id, i]))
    items = items
      .map((item, i) => ({ item, at: place.get(idOf(item) ?? '') ?? order.length + i }))
      .sort((x, y) => x.at - y.at)
      .map((x) => x.item)
  }
  return items
}

/** The state with the patch applied. What it does not change is kept as it was (the same objects). */
export function applyStatePatch<T>(state: T, patch: StatePatch): T {
  if (!isObj(state)) return state
  const next = applyFields(state, patch)
  if (patch.settings) next.settings = applyFields(isObj(next.settings) ? next.settings : {}, patch.settings)
  for (const name of LISTS) {
    const list = patch[name]
    if (!list) continue
    const items = applyList(state[name], list)
    if (items.length || ALWAYS.includes(name)) next[name] = items
    else delete next[name]
  }
  // Each of two windows took one of the last two workbenches away at once: neither would leave the state
  // with none, which is no state a later start can read. The one that would go last stays.
  const had = state.workbenches
  if (Array.isArray(had) && had.length && Array.isArray(next.workbenches) && !next.workbenches.length) next.workbenches = had.slice(-1)
  return next as T
}

/** The patch without what it says of one setting. */
export function patchWithoutSetting(patch: StatePatch, name: string): StatePatch {
  const { set, unset } = patch.settings ?? {}
  if (!(set && name in set) && !unset?.includes(name)) return patch
  const { settings: _settings, ...rest } = patch
  const { [name]: _own, ...others } = set ?? {}
  const left = unset?.filter((k) => k !== name) ?? []
  if (!Object.keys(others).length && !left.length) return rest
  return { ...rest, settings: { ...(Object.keys(others).length ? { set: others } : {}), ...(left.length ? { unset: left } : {}) } }
}

const isFieldsPatch = (v: Obj): boolean =>
  (v.set === undefined || isObj(v.set)) && (v.unset === undefined || (Array.isArray(v.unset) && v.unset.every((k) => typeof k === 'string')))

/** Whether a value is a patch as diffState makes them (one from a window is checked before it is applied). */
export function isStatePatch(value: unknown): value is StatePatch {
  if (!isObj(value)) return false
  if (!isFieldsPatch(value)) return false
  if (value.settings !== undefined && !(isObj(value.settings) && isFieldsPatch(value.settings))) return false
  for (const name of LISTS) {
    const list = value[name]
    if (list === undefined) continue
    if (!isObj(list)) return false
    if (list.add !== undefined && !(Array.isArray(list.add) && list.add.every((item) => idOf(item) !== null))) return false
    if (list.remove !== undefined && !(Array.isArray(list.remove) && list.remove.every((id) => typeof id === 'string'))) return false
    if (list.order !== undefined && !(Array.isArray(list.order) && list.order.every((id) => typeof id === 'string'))) return false
    if (
      list.change !== undefined &&
      !(Array.isArray(list.change) && list.change.every((c) => isObj(c) && typeof c.id === 'string' && isFieldsPatch(c)))
    )
      return false
  }
  return true
}

/** Another window's patch, with how many of this window's the main process had applied before it. */
export interface HeardChange {
  patch: StatePatch
  n: number
}

/**
 * A window's side of the state: what it shows, kept in step with the main process's.
 *
 * A change made here is sent as a patch (`sending`) and shown at once; the main process says
 * when it has applied it (`applied`). A change from another window (`received`) comes in the
 * order the main process applied it, after this window's patches up to the one it names: it is
 * put under this window's patches not yet applied there, and under what is not sent yet, so the
 * window shows what the main process will have once those come.
 *
 * A page hears of a change (`heard`) and may work it out only later (`workedOut`). What the main
 * process says meanwhile waits for that, so all it says counts in the order it said it.
 */
export class StateFollower<T> {
  /** The main process's state, as far as it has said. */
  private known: T
  /** That, with this window's patches it has not said it applied. */
  private expected: T
  private waiting: { n: number; patch: StatePatch }[] = []
  private sent = 0
  /** What the main process said and is not taken in yet: changes from other windows, and how far it has applied this one's. */
  private said: (HeardChange | number)[] = []

  constructor(state: T) {
    this.known = state
    this.expected = state
  }

  /** The patch to send for the state shown now (with its number), or null when it changed nothing. */
  sending(shown: T): { n: number; patch: StatePatch } | null {
    const patch = diffState(this.expected, shown)
    if (!patch) return null
    const out = { n: ++this.sent, patch }
    this.waiting.push(out)
    this.expected = shown
    return out
  }

  /** The main process applied this window's patches up to `n`. */
  applied(n: number): void {
    if (this.said.length) this.said.push(n)
    else this.confirm(n)
  }

  private confirm(n: number): void {
    while (this.waiting.length && this.waiting[0]!.n <= n) this.known = applyStatePatch(this.known, this.waiting.shift()!.patch)
  }

  /** Another window's patch, applied after this one's up to `n`: to be given to `workedOut`, each in turn. */
  heard(patch: StatePatch, n: number): HeardChange {
    const change = { patch, n }
    this.said.push(change)
    return change
  }

  /** The state to show with a change heard of, given the one shown. */
  workedOut(change: HeardChange, shown: T): T {
    if (this.said[0] === change) this.said.shift()
    const next = this.take(change, shown)
    while (typeof this.said[0] === 'number') this.confirm(this.said.shift() as number)
    return next
  }

  /** A change heard of and worked out at once. */
  received(patch: StatePatch, n: number, shown: T): T {
    return this.workedOut(this.heard(patch, n), shown)
  }

  private take({ patch, n }: HeardChange, shown: T): T {
    this.confirm(n)
    const notSent = diffState(this.expected, shown)
    this.known = applyStatePatch(this.known, patch)
    let next = this.known
    for (const w of this.waiting) next = applyStatePatch(next, w.patch)
    this.expected = next
    return notSent ? applyStatePatch(next, notSent) : next
  }
}
