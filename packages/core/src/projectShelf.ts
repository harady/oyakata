// A project's heading in the sidebar can be pinned (it moves to the top) or archived (it leaves the list,
// to be brought back from the Archived list). As with a session, nothing is stopped or deleted: the
// folder and the conversations are not touched. A project comes back by itself when a session is started
// in its folder.

import type { Session, SessionStatus } from './index.ts'
import type { SameProjects, SessionGroup } from './projects.ts'

export interface ProjectShelf {
  /** Keys of the pinned projects. */
  pinned: readonly string[]
  /** Archived projects: the key, and the sessions it had when it was archived. */
  archived: Readonly<Record<string, readonly string[]>>
}

export const EMPTY_SHELF: ProjectShelf = { pinned: [], archived: {} }

export function isEmptyShelf(shelf: ProjectShelf): boolean {
  return shelf.pinned.length === 0 && Object.keys(shelf.archived).length === 0
}

/** The shelf as it was saved, whatever shape that is. */
export function parseShelf(raw: unknown): ProjectShelf {
  if (typeof raw !== 'object' || raw === null) return EMPTY_SHELF
  const { pinned, archived } = raw as { pinned?: unknown; archived?: unknown }
  const keys = Array.isArray(pinned) ? [...new Set(pinned.filter((k): k is string => typeof k === 'string' && k !== ''))] : []
  const gone: Record<string, readonly string[]> = {}
  if (typeof archived === 'object' && archived !== null && !Array.isArray(archived)) {
    for (const [key, ids] of Object.entries(archived)) {
      if (key !== '' && Array.isArray(ids)) gone[key] = ids.filter((id): id is string => typeof id === 'string')
    }
  }
  return { pinned: keys, archived: gone }
}

/**
 * The shelf by the keys the list has, for a project saved under more than one path: pinned when one of
 * them is, archived with the sessions of all that are. What is saved stays under its own path.
 */
export function shelfAsListed(shelf: ProjectShelf, same: SameProjects): ProjectShelf {
  if (!same.size) return shelf
  const listed = (key: string) => same.get(key)?.key ?? key
  const archived: Record<string, readonly string[]> = {}
  for (const [key, ids] of Object.entries(shelf.archived)) archived[listed(key)] = [...(archived[listed(key)] ?? []), ...ids]
  return { pinned: [...new Set(shelf.pinned.map(listed))], archived }
}

/**
 * What is taken off the shelf when projects come back because of a session: every path the project is
 * archived under, or it would go away again once that session has ended.
 */
export function shelfKeysOf(back: ReadonlySet<string>, shelf: ProjectShelf, same: SameProjects): string[] {
  const listed = (key: string) => same.get(key)?.key ?? key
  const came = new Set([...back].map(listed))
  return Object.keys(shelf.archived).filter((key) => came.has(listed(key)))
}

export function setProjectPinned(shelf: ProjectShelf, key: string, pinned: boolean): ProjectShelf {
  const rest = shelf.pinned.filter((k) => k !== key)
  return { ...shelf, pinned: pinned ? [...rest, key] : rest }
}

/** Archives a project, keeping what it has now: a session that is not among them brings it back. */
export function archiveProject(shelf: ProjectShelf, key: string, sessionIds: readonly string[]): ProjectShelf {
  return { pinned: shelf.pinned.filter((k) => k !== key), archived: { ...shelf.archived, [key]: [...sessionIds] } }
}

export function unarchiveProject(shelf: ProjectShelf, key: string): ProjectShelf {
  const { [key]: _gone, ...rest } = shelf.archived
  return { ...shelf, archived: rest }
}

/** Whether a session has a program running: anything but one not started, or ended. */
export function sessionRuns(status: SessionStatus): boolean {
  return status !== 'not-started' && status !== 'exited'
}

/** The sessions of a project that run, which keep it from being archived. */
export function runningSessions(sessions: readonly Session[], statusOf: (id: string) => SessionStatus): Session[] {
  return sessions.filter((s) => sessionRuns(statusOf(s.id)))
}

export interface ShelvedGroups {
  /** What the list shows: the pinned projects first, in the order they were in, then the rest. */
  shown: SessionGroup[]
  /** The archived projects that have sessions in the list. */
  archived: SessionGroup[]
  /** The shelf without the projects that came back. The same object when none did. */
  shelf: ProjectShelf
}

/**
 * The archived projects that come back: one with a session started since it was archived, or with one
 * that runs again (an old session resumed). `groups` are the whole projects, not narrowed by a filter, so
 * that a session out of sight still counts.
 */
export function projectsComingBack(
  groups: readonly SessionGroup[],
  shelf: ProjectShelf,
  canShelve: (group: SessionGroup) => boolean,
  statusOf: (id: string) => SessionStatus,
): Set<string> {
  const back = new Set<string>()
  for (const group of groups) {
    const before = canShelve(group) ? shelf.archived[group.key] : undefined
    if (before && group.sessions.some((s) => !before.includes(s.id) || sessionRuns(statusOf(s.id)))) back.add(group.key)
  }
  return back
}

/**
 * Splits the groups of the list by the shelf. `canShelve` says which groups are projects (the others are
 * left as they are); `back` are the projects that come back (see `projectsComingBack`). A project that is
 * not among the groups now (narrowed away by a filter, or with no session) keeps its place on the shelf.
 */
export function shelveGroups(
  groups: readonly SessionGroup[],
  shelf: ProjectShelf,
  canShelve: (group: SessionGroup) => boolean,
  back: ReadonlySet<string> = new Set(),
): ShelvedGroups {
  const archived: SessionGroup[] = []
  const open: SessionGroup[] = []
  for (const group of groups) {
    if (canShelve(group) && shelf.archived[group.key] && !back.has(group.key)) archived.push(group)
    else open.push(group)
  }
  const pinned = new Set(shelf.pinned)
  const shown = [...open.filter((g) => canShelve(g) && pinned.has(g.key)), ...open.filter((g) => !(canShelve(g) && pinned.has(g.key)))]
  return { shown, archived, shelf: [...back].reduce(unarchiveProject, shelf) }
}
