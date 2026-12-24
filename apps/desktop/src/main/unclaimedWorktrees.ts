// Worktrees just made for an app on another computer, until it says that it has heard of them (see
// `worktrees:claim` in farCalls/worktrees.ts). One it never heard of, as its connection was cut on
// the way, is taken back: it would be left there under a name the app does not know, and the next try
// would make a second one.

import { git } from './worktrees'

/** An app that has heard says so at once. By then its connection counts as lost at its own end too (QUIET_MS in farFolder.ts). */
const CLAIM_MS = 60_000

const unclaimed = new Map<string, { timer: ReturnType<typeof setTimeout>; takeBack: () => Promise<void> }>()
/** Being taken back now. */
const going = new Set<Promise<void>>()

/** What is in a worktree and where its branch is; null when that cannot be told. */
async function stateOf(path: string): Promise<string | null> {
  const status = await git(path, ['status', '--porcelain=v2', '--branch', '--untracked-files=all'], 60_000)
  return status.ok ? status.out : null
}

/** One was made, and is known by `mark`. `remove` takes it away again; not done once anything in it changed. Resolves once it was looked at as it is now. */
export function awaitClaim(mark: string, path: string, remove: () => Promise<unknown>, ms = CLAIM_MS): Promise<unknown> {
  const asMade = stateOf(path)
  const takeBack = (): Promise<void> => {
    const waits = unclaimed.get(mark)
    if (!waits) return Promise.resolve()
    clearTimeout(waits.timer)
    unclaimed.delete(mark)
    const done = (async () => {
      const before = await asMade
      if (before !== null && before === (await stateOf(path))) await remove()
    })().catch(() => {}).finally(() => going.delete(done))
    going.add(done)
    return done
  }
  const timer = setTimeout(() => void takeBack(), ms)
  timer.unref()
  unclaimed.set(mark, { timer, takeBack })
  return asMade
}

/** The app has heard of it. False when it was taken back meanwhile, or is being. */
export function claimWorktree(mark: unknown): boolean {
  const waits = typeof mark === 'string' ? unclaimed.get(mark) : undefined
  if (!waits) return false
  clearTimeout(waits.timer)
  return unclaimed.delete(mark as string)
}

/** The app is gone: takes back all it has not heard of. */
export async function takeBackUnclaimed(): Promise<void> {
  await Promise.all([...[...unclaimed.values()].map(({ takeBack }) => takeBack()), ...going])
}
