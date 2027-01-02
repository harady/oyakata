// The jump palette: a search over every session, to show one in a keystroke.
// With nothing typed it lists the few sessions most worth going to: those
// waiting on the user first, then those done, then those working, then idle.

import { listedWorkbenches, vendorById, vendorProgram, type AppState, type Session, type Workbench } from './index.ts'
import { sessionsInLayout } from './layout.ts'
import type { SessionStatus } from './status.ts'
import { projectFolder } from './worktrees.ts'

export interface JumpItem {
  session: Session
  status: SessionStatus
  pullRequestNumber?: number
  /** Its pull request's title, when GitHub gave one. */
  pullRequestTitle?: string
  /** The workbench showing it, or null when no workbench does. */
  workbenchId: string | null
  workbenchName: string | null
}

/** How many recent sessions the palette shows at first and gives digit shortcuts. */
export const RECENT_JUMPS = 6

/**
 * Lower comes first: what needs the user, then what is done, then what works, then the rest. One
 * whose agent ended in the middle of a turn is news like a done one until the user has looked at it.
 * One that the user or the app stopped is never marked so (see `endedMidway`).
 */
function urgency({ status, session }: Pick<JumpItem, 'status' | 'session'>): number {
  if (status === 'needs-approval') return 0
  if (status === 'waiting' || status === 'quiet' || (status === 'exited' && session.unread && session.endedMidway)) return 1
  if (status === 'working') return 2
  if (status === 'running') return 3
  return 4
}

/** The workbenches whose name has what is typed, as the sidebar lists them, the one in view last. Bots' own are left out: a bot is found by its session. */
export function jumpWorkbenches(state: AppState, query: string, bots: ReadonlySet<string>): Workbench[] {
  const q = query.trim().normalize('NFC').toLowerCase()
  if (!q) return []
  return listedWorkbenches(state)
    .filter((w) => !bots.has(w.id) && w.name.normalize('NFC').toLowerCase().includes(q))
    .sort((a, b) => Number(a.id === state.activeWorkbenchId) - Number(b.id === state.activeWorkbenchId))
}

function folderName(path: string): string {
  return path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? path
}

/**
 * The palette's rows. Nothing typed: sessions by urgency,
 * then by last activity, leaving out the one being looked at unless it
 * needs the user or is done. Something typed: every session whose title,
 * agent, folder, project, branch or pull request (its number or title) has it, title matches
 * first, then by last activity.
 */
export function jumpItems(
  state: AppState,
  statusOf: (sessionId: string) => SessionStatus,
  query: string,
  currentSessionId: string | null,
  pullRequestOf?: (session: Session) => { number: number; title?: string } | undefined,
): JumpItem[] {
  const where = new Map<string, { id: string; name: string }>()
  // The active workbench first, so a session shown in several is reached where the user is.
  const workbenches = [...state.workbenches].sort((a, b) => Number(b.id === state.activeWorkbenchId) - Number(a.id === state.activeWorkbenchId))
  for (const wb of workbenches) for (const id of sessionsInLayout(wb.layout)) if (!where.has(id)) where.set(id, { id: wb.id, name: wb.name })
  const items = state.sessions
    .filter((s) => !s.draft && !s.archived)
    .map((session) => {
      const wb = where.get(session.id)
      const pr = pullRequestOf?.(session)
      return { session, status: statusOf(session.id), workbenchId: wb?.id ?? null, workbenchName: wb?.name ?? null, pullRequestNumber: pr?.number, pullRequestTitle: pr?.title }
    })
  const recent = (a: JumpItem, b: JumpItem) => (b.session.lastActiveAt ?? b.session.createdAt) - (a.session.lastActiveAt ?? a.session.createdAt)
  const q = query.trim().normalize('NFC').toLowerCase()
  const pullNumber = /^#([1-9]\d*)$/.exec(q)?.[1]
  if (!q) {
    return items
      .filter((i) => i.session.id !== currentSessionId || urgency(i) <= 1)
      .sort((a, b) => urgency(a) - urgency(b) || recent(a, b))
  }
  const matches = (text: string | undefined) => text?.normalize('NFC').toLowerCase().includes(q)
  const score = (i: JumpItem) => {
    if (pullNumber) return String(i.pullRequestNumber) === pullNumber ? 0 : -1
    if (matches(i.session.title)) return 0
    // The program's name finds it too: 'code' still finds a Claude session.
    if (vendorById(i.session.vendor).label.toLowerCase().includes(q) || vendorProgram(i.session.vendor).toLowerCase().includes(q)) return 1
    if (matches(folderName(i.session.cwd)) || matches(folderName(projectFolder(i.session))) || matches(i.session.worktree?.branch)) return 1
    // Its pull request: the number without # (exactly, as with #), or words of its title.
    if ((i.pullRequestNumber !== undefined && String(i.pullRequestNumber) === q) || matches(i.pullRequestTitle)) return 1
    return -1
  }
  return items
    .map((i) => ({ i, s: score(i) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s || recent(a.i, b.i))
    .map((x) => x.i)
}
