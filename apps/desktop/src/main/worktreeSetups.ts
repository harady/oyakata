// The new worktrees whose setup command has not succeeded yet (see terminalLifecycle.ts in the page),
// kept here and in a file, so that a session waiting for one still waits after its page is gone: the
// app restarted, or its window closed or folded to its icon. The page a session waits in tells of
// it; once that page is gone, the page that would start the session takes it over.

import { mkdirSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'
import type { KeptSetup, SetupShell } from '../shared/api'
import { isUnread, readJsonKeepingUnreadable, writeWholeSync } from './fileInPlace.ts'

/** `page`: the one it waits in, by its ID; none after the app was closed. */
const setups = new Map<string, { page?: number; setup: KeptSetup }>()
let file: string | null = null
let gone: (pageId: number) => boolean = () => false

const record = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {})
const isText = (x: unknown): x is string => typeof x === 'string'

function parseTree(raw: unknown): SetupShell['worktree'] | null {
  const { root, path, branch } = record(raw)
  return isText(root) && root && isText(path) && path && isText(branch) ? { root, path, branch } : null
}

/** What a page says of a setup, or the file does; null when it is neither to be run nor asked about. */
export function parseSetup(raw: unknown): KeptSetup | null {
  const { state, shellId, waiting, launch, tree, from } = record(raw)
  if (state !== 'looking' && state !== 'asking' && state !== 'running' && state !== 'failed' && state !== 'closed') return null
  if (!isText(shellId) || typeof waiting !== 'boolean') return null
  const shell = record(launch)
  const place = parseTree(shell.worktree)
  const runs = isText(shell.file) && Array.isArray(shell.args) && shell.args.every(isText) && place
    ? { file: shell.file, args: shell.args, worktree: place, ...(isText(shell.command) ? { command: shell.command } : {}) }
    : null
  const asked = parseTree(tree)
  if (shellId ? !runs : !asked) return null
  return { state, shellId, waiting, ...(runs ? { launch: runs } : {}), ...(asked ? { tree: asked } : {}), ...(isText(from) ? { from } : {}) }
}

/** Reads what waited as the app closed. `pageGone`: whether a page is there no more; `listed`: the sessions there are, when that is known. */
export function startWorktreeSetups(at: string, pageGone: typeof gone, listed: ReadonlySet<string> | null): void {
  file = at
  gone = pageGone
  setups.clear()
  let dropped = false
  for (const [id, raw] of Object.entries(record(readJsonKeepingUnreadable(at)))) {
    const setup = !listed || listed.has(id) ? parseSetup(raw) : null
    if (setup) setups.set(id, { setup })
    else dropped = true
  }
  if (dropped) save()
}

function save(): void {
  if (!file || isUnread(file)) return
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeWholeSync(`${file}.tmp`, JSON.stringify(Object.fromEntries([...setups].map(([id, s]) => [id, s.setup]))), 0o600)
    renameSync(`${file}.tmp`, file)
  } catch (err) {
    console.warn("Oyakata could not save which sessions wait for their worktree's setup:", err)
  }
}

/** How the setup of a session's worktree goes in this page; null once there is nothing to wait for or to run again. */
export function keepSetup(sessionId: string, page: number, setup: KeptSetup | null): void {
  const had = setups.get(sessionId)
  // It waits in another window: that one tells.
  if (had && had.page !== page && had.page !== undefined && !gone(had.page)) return
  if (setup) setups.set(sessionId, { page, setup })
  else if (!setups.delete(sessionId)) return
  save()
}

/**
 * What a page now gone left of a session's setup, this page's from now on; 'elsewhere' while the
 * session waits for it in another window, and null when there is none.
 */
export function takeSetup(sessionId: string, page: number): KeptSetup | 'elsewhere' | null {
  const had = setups.get(sessionId)
  if (!had) return null
  // A page that asks has nothing of it: loaded again, it is as good as another one.
  if (had.page !== undefined && had.page !== page && !gone(had.page)) return had.setup.waiting ? 'elsewhere' : null
  had.page = page
  return had.setup
}
