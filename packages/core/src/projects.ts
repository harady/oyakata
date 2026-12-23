// How the sidebar lists sessions: grouped by folder (a project), status or
// date, or not at all, and sorted by last activity, creation or name.

import type { AppState, Session } from './index.ts'
import { needsAttention, STATUS_LABEL, type SessionStatus } from './status.ts'
import { projectFolder } from './worktrees.ts'
import { placePlatform } from './place.ts'

export type GroupBy = 'folder' | 'status' | 'date' | 'none'
export type SortBy = 'updated' | 'created' | 'name'

export interface ListView {
  groupBy: GroupBy
  /** Only show sessions belonging to this normalized project folder. */
  projectFilter?: string
  sortBy: SortBy
  /** Oldest (or A) first when true. */
  ascending: boolean
  statusFilter?: (typeof STATUS_FILTERS)[number]['key']
  /** The projects as the person arranged them. Missing: the ones the workbench in use works in come first. */
  projectsBy?: 'hand'
}

export const DEFAULT_LIST_VIEW: ListView = { groupBy: 'folder', sortBy: 'updated', ascending: false }

const SORT_BYS: readonly SortBy[] = ['updated', 'created', 'name']

/** Reads a saved list view, falling back to the default for anything unknown. */
export function parseListView(raw: unknown): ListView {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof ListView, unknown>>
  const statusFilter = STATUS_FILTERS.find((g) => g.key === r.statusFilter)?.key
  const sortBy = SORT_BYS.find((by) => by === r.sortBy) ?? DEFAULT_LIST_VIEW.sortBy
  return {
    // The sidebar groups by project and sorts newest first (A to Z by name): what an older version saved for
    // these is read as the default.
    groupBy: DEFAULT_LIST_VIEW.groupBy,
    sortBy,
    ascending: sortBy === 'name',
    ...(typeof r.projectFilter === 'string' && r.projectFilter && { projectFilter: r.projectFilter }),
    ...(statusFilter && { statusFilter }),
    ...(r.projectsBy === 'hand' && { projectsBy: 'hand' as const }),
  }
}

export function isDefaultListView(view: ListView): boolean {
  return (
    view.groupBy === DEFAULT_LIST_VIEW.groupBy &&
    view.sortBy === DEFAULT_LIST_VIEW.sortBy &&
    view.ascending === DEFAULT_LIST_VIEW.ascending &&
    view.projectFilter === undefined &&
    view.statusFilter === undefined &&
    view.projectsBy === undefined
  )
}

/** When a session last did something, or when it was created if it has done nothing yet. */
export function lastUpdated(session: Session): number {
  return session.lastActiveAt ?? session.createdAt
}

/** Records that a session did something now. */
export function touchSession(state: AppState, sessionId: string, at: number): AppState {
  if (!state.sessions.some((s) => s.id === sessionId && s.lastActiveAt !== at)) return state
  return { ...state, sessions: state.sessions.map((s) => (s.id === sessionId ? { ...s, lastActiveAt: at } : s)) }
}

export interface SessionGroup {
  /** Stable key, for remembering which groups are folded. */
  key: string
  /** Heading shown in the sidebar. Empty when not grouped. */
  label: string
  /** Longer text for a tooltip, such as the folder's full path. */
  detail?: string
  sessions: Session[]
}

/**
 * A folder path reduced to a key: separators unified, trailing ones dropped, case folded on Windows
 * and macOS. A folder on another machine (see place.ts) is folded as that machine's disks are, not
 * this computer's: one with a drive letter is on Windows, and any other on Linux, which does not.
 */
export function projectKey(path: string, platform: string): string {
  const unified = path.replace(/\\/g, '/').replace(/\/+$/, '') || '/'
  return /^(?:win32|darwin)$/.test(placePlatform(path, platform)) ? unified.toLowerCase() : unified
}

/** The projects reached by more than one path: each other path's key, with the key and folder they are listed by. */
export type SameProjects = ReadonlyMap<string, { key: string; folder: string }>

/**
 * Finds the projects whose paths differ but are one folder on disk: a repository opened through a link
 * is named by the link there, and by its real place in the worktrees git makes of it. They are listed
 * by the path of the oldest session. `placeOf` gives a folder's real place, undefined while it is not known.
 */
export function sameProjects(sessions: readonly Session[], placeOf: (folder: string) => string | undefined, platform: string): SameProjects {
  const listedBy = new Map<string, { key: string; folder: string }>()
  const same = new Map<string, { key: string; folder: string }>()
  for (const s of [...sessions].sort((a, b) => a.createdAt - b.createdAt)) {
    const folder = projectFolder(s)
    const place = placeOf(folder)
    if (place === undefined || isScratchFolder(folder)) continue
    const key = projectKey(folder, platform)
    const first = listedBy.get(projectKey(place, platform))
    if (!first) listedBy.set(projectKey(place, platform), { key, folder })
    else if (first.key !== key) same.set(key, first)
  }
  return same
}

/** The key of the project a folder is listed under. */
export function listedProjectKey(folder: string, platform: string, same?: SameProjects): string {
  const key = projectKey(folder, platform)
  return same?.get(key)?.key ?? key
}

/** Where each project-less session gets a folder of its own: <home>/Oyakata/scratch/<name>, outside the app's own data. */
export const SCRATCH_PARENT = 'Oyakata'
export const SCRATCH_FOLDER = 'scratch'

/** A folder made for a session started without a project. */
export function isScratchFolder(path: string): boolean {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts.length >= 3 && parts[parts.length - 3] === SCRATCH_PARENT && parts[parts.length - 2] === SCRATCH_FOLDER
}

/** The sidebar group the project-less sessions go in. */
export const NO_PROJECT_KEY = 'no-project'

function lastParts(path: string, count: number): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts.slice(-count).join('/') || path
}

/** The choices shared by grouping and filtering. */
export const STATUS_GROUPS = [
  { key: 'status:needs-approval', label: STATUS_LABEL['needs-approval'], statuses: ['needs-approval'] },
  { key: 'status:working', label: STATUS_LABEL.working, statuses: ['working'] },
  { key: 'status:background', label: STATUS_LABEL.background, statuses: ['background'] },
  { key: 'status:waiting', label: STATUS_LABEL.waiting, statuses: ['waiting', 'quiet'] },
  { key: 'status:running', label: STATUS_LABEL.running, statuses: ['running'] },
  { key: 'status:stopped', label: 'Not running', statuses: ['not-started', 'exited'] },
] as const satisfies readonly { key: string; label: string; statuses: readonly SessionStatus[] }[]

const ATTENTION_FILTER = { key: 'status:attention', label: 'Needs attention' } as const
const WORKING_FILTER = { key: 'status:working', label: STATUS_LABEL.working, statuses: ['working', 'background'] } as const
/** What the list can be narrowed to: what needs the person, or what is working (a subagent too). */
export const STATUS_FILTERS = [ATTENTION_FILTER, WORKING_FILTER] as const

/** Local midnight `days` days earlier. Not that many times 24 hours: a day the clocks change is longer or shorter. */
function daysBefore(midnight: number, days: number): number {
  const d = new Date(midnight)
  d.setDate(d.getDate() - days)
  return d.setHours(0, 0, 0, 0)
}

/** Date groups, newest first. `startOfToday` is local midnight. */
function dateGroup(time: number, startOfToday: number): { key: string; label: string; rank: number } {
  if (time >= startOfToday) return { key: 'date:today', label: 'Today', rank: 0 }
  if (time >= daysBefore(startOfToday, 1)) return { key: 'date:yesterday', label: 'Yesterday', rank: 1 }
  if (time >= daysBefore(startOfToday, 7)) return { key: 'date:week', label: 'Previous 7 days', rank: 2 }
  if (time >= daysBefore(startOfToday, 30)) return { key: 'date:month', label: 'Previous 30 days', rank: 3 }
  return { key: 'date:older', label: 'Older', rank: 4 }
}

export interface ListContext {
  platform: string
  statusOf: (sessionId: string) => SessionStatus
  /** Normalized paths reported by Git; a session's saved branch can be out of date. */
  detachedWorktrees?: ReadonlySet<string>
  /** Leave out the sessions in those (the setting `hideDetachedWorktrees`). */
  hideDetached?: boolean
  /** Projects reached by more than one path, listed as one. */
  sameProjects?: SameProjects
  /** Local midnight today, for the date groups. */
  startOfToday: number
}

function compareSessions(view: ListView): (a: Session, b: Session) => number {
  const dir = view.ascending ? 1 : -1
  return (a, b) => {
    // Pinned sessions stay at the top, whatever the order.
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
    let d = 0
    if (view.sortBy === 'name') d = a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true })
    else if (view.sortBy === 'created') d = a.createdAt - b.createdAt
    else d = lastUpdated(a) - lastUpdated(b)
    return d * dir || (b.createdAt - a.createdAt)
  }
}

/** Filters and sorts the sessions, then groups them. Status and date groups have a fixed order. */
export function groupSessions(allSessions: readonly Session[], view: ListView, ctx: ListContext): SessionGroup[] {
  const project = view.projectFilter && (ctx.sameProjects?.get(view.projectFilter)?.key ?? view.projectFilter)
  const sessions = project ? allSessions.filter((s) => listedProjectKey(projectFolder(s), ctx.platform, ctx.sameProjects) === project) : allSessions
  const filter: readonly SessionStatus[] | undefined = view.statusFilter === WORKING_FILTER.key ? WORKING_FILTER.statuses : undefined
  const matches = view.statusFilter === ATTENTION_FILTER.key
    ? needsAttention
    : filter ? (status: SessionStatus) => filter.includes(status) : null
  const sorted = sessions.filter((s) =>
    (!matches || matches(ctx.statusOf(s.id))) &&
    !(ctx.hideDetached && s.worktree && ctx.detachedWorktrees?.has(projectKey(s.worktree.path, ctx.platform)))
  ).sort(compareSessions(view))
  if (view.groupBy === 'none') return sorted.length ? [{ key: 'all', label: '', sessions: sorted }] : []

  if (view.groupBy === 'status') {
    return STATUS_GROUPS.map((g) => ({
      key: g.key,
      label: g.label,
      sessions: sorted.filter((s) => {
        const status = ctx.statusOf(s.id)
        return g.statuses.some((value) => value === status)
      }),
    })).filter((g) => g.sessions.length > 0)
  }

  if (view.groupBy === 'date') {
    const time = view.sortBy === 'created' ? (s: Session) => s.createdAt : lastUpdated
    const byKey = new Map<string, SessionGroup & { rank: number }>()
    for (const s of sorted) {
      const g = dateGroup(time(s), ctx.startOfToday)
      let group = byKey.get(g.key)
      if (!group) byKey.set(g.key, (group = { key: g.key, label: g.label, rank: g.rank, sessions: [] }))
      group.sessions.push(s)
    }
    const dir = view.ascending && view.sortBy !== 'name' ? -1 : 1
    return [...byKey.values()].sort((a, b) => (a.rank - b.rank) * dir).map(({ rank: _rank, ...g }) => g)
  }

  // Folder: one group per project. A session in a worktree belongs to its repository's group.
  const byKey = new Map<string, SessionGroup>()
  for (const s of sorted) {
    const own = projectFolder(s)
    const folder = ctx.sameProjects?.get(projectKey(own, ctx.platform))?.folder ?? own
    const scratch = isScratchFolder(folder)
    const key = scratch ? NO_PROJECT_KEY : projectKey(folder, ctx.platform)
    let group = byKey.get(key)
    if (!group) byKey.set(key, (group = scratch ? { key, label: 'No project', sessions: [] } : { key, label: lastParts(folder, 1), detail: folder, sessions: [] }))
    group.sessions.push(s)
  }
  const groups = [...byKey.values()]
  // Two folders with the same name: show each with its parent folder.
  const counts = new Map<string, number>()
  for (const g of groups) counts.set(g.label, (counts.get(g.label) ?? 0) + 1)
  for (const g of groups) if ((counts.get(g.label) ?? 0) > 1) g.label = lastParts(g.detail!, 2)
  if (view.sortBy === 'name') {
    const dir = view.ascending ? 1 : -1
    groups.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base', numeric: true }) * dir)
  }
  return groups
}
