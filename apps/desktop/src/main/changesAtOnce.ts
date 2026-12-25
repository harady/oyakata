// Staging, unstaging and discarding the files a list of changes shows, all at once. Only the files
// that were shown are touched, and only those still changed: one written meanwhile is left alone. A
// file that clashes is left out, as staging it says it is resolved and discarding it loses the work.

import { lstat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { AtOnceResult } from '../shared/api'
import { allNewFiles, disabledFilters, folderOk, gitIn, indexPath, NO_INDEX_HOOKS, repoOf, repositoriesAmong, stampOf, type Repo } from './changes'
import { clashed } from './conflictMarks'
import { ownFiltersBeforeTrust } from './repoFilters'

/** Files taken at once, at most: more than any list shows. */
const FILES_MAX = 100_000
/** A repository with many files, or a slow disk, takes its time. */
const WRITE_MS = 5 * 60_000

interface Asked {
  path: string
  oldPath?: string
  untracked: boolean
  /** Which writing of the file the person was asked about (see stampOf). */
  stamp?: string
}

/** What was asked for, read with care: it may come from another machine's app. */
function askedFor(files: unknown): Asked[] | null {
  if (!Array.isArray(files) || !files.length || files.length > FILES_MAX) return null
  const asked = new Map<string, Asked>()
  for (const file of files as unknown[]) {
    const { path, oldPath, untracked, stamp } = (file ?? {}) as Record<string, unknown>
    if (typeof path !== 'string' || (oldPath !== undefined && typeof oldPath !== 'string')) return null
    asked.set(path, { path, ...(oldPath !== undefined ? { oldPath } : {}), untracked: untracked === true, ...(typeof stamp === 'string' ? { stamp } : {}) })
  }
  return [...asked.values()]
}

/** What of a folder differs from what is staged: tracked files, with the kind of file staged (its mode), and new ones. */
interface Changed {
  tracked: Map<string, string>
  fresh: Set<string>
  /** Those that clash, in neither of the others. */
  clashing: Set<string>
}

/** Null when Git cannot tell. */
async function changedNow(repo: Repo): Promise<Changed | null> {
  const [out, fresh] = await Promise.all([
    gitIn(repo, ['diff', '--raw', '-z', '--no-renames', '--no-ext-diff', '--no-textconv']),
    allNewFiles(repo),
  ])
  if (!out.ok || !fresh) return null
  const parts = out.out.split('\0')
  const tracked = new Map<string, string>()
  const clashing = new Set<string>()
  // ":100644 100644 <id> <id> M", then the path. One that clashes is named with U, and may be named again.
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [before = '', , , , kind = ''] = parts[i]!.split(' ')
    if (kind === 'U') clashing.add(parts[i + 1]!)
    else tracked.set(parts[i + 1]!, before.slice(1))
  }
  for (const path of clashing) tracked.delete(path)
  return { tracked, fresh: new Set(fresh), clashing }
}
const has = (now: Changed, path: string) => now.tracked.has(path) || now.fresh.has(path) || now.clashing.has(path)

/** Those of the paths that Git passes through a program, as Git LFS does. */
async function withFilters(repo: Repo, paths: readonly string[]): Promise<Set<string> | null> {
  const attrs = await gitIn(repo, ['check-attr', '-z', '--stdin', 'filter'], undefined, paths.join('\0') + '\0')
  if (!attrs.ok) return null
  const parts = attrs.out.split('\0')
  const filtered = new Set<string>()
  for (let i = 0; i + 2 < parts.length; i += 3) if (parts[i + 2] !== 'unspecified' && parts[i + 2] !== 'unset') filtered.add(parts[i]!)
  return filtered
}

const list = (paths: readonly string[]) => paths.join('\0') + '\0'
/** Paths as Git takes them, as they are (no patterns). */
const pathspecs = (paths: readonly string[]) => list(paths.map((path) => `:(top,literal)${path}`))
const FROM_INPUT = ['--pathspec-from-file=-', '--pathspec-file-nul']

/** Stages the files shown (`stage`), or takes them out of what is staged. */
export async function stageChangeFiles(folder: unknown, stage: unknown, files: unknown): Promise<AtOnceResult | 'failed'> {
  const asked = askedFor(files)
  if (!asked || !folderOk(folder) || typeof stage !== 'boolean') return 'failed'
  const repo = await repoOf(folder)
  if (!repo) return 'failed'
  const fits = (file: Asked) => indexPath(file.path) && (file.oldPath === undefined || indexPath(file.oldPath))
  const failed = asked.filter((file) => !fits(file)).map((file) => file.path)
  let good = asked.filter(fits)
  if (!stage) {
    const clashing = new Set((await clashed(repo)).now)
    failed.push(...good.filter((file) => clashing.has(file.path)).map((file) => file.path))
    good = good.filter((file) => !clashing.has(file.path))
    if (!good.length) return { done: 0, failed, filtered: [] }
    const paths = good.flatMap((file) => (file.oldPath === undefined ? [file.path] : [file.oldPath, file.path]))
    const out = await gitIn(repo, [...NO_INDEX_HOOKS, 'reset', '--no-refresh', '--quiet', ...FROM_INPUT], WRITE_MS, pathspecs(paths))
    return out.ok ? { done: good.length, failed, filtered: [] } : 'failed'
  }
  const now = await changedNow(repo)
  if (!now) return 'failed'
  // What is no longer changed needs no staging, and Git would refuse them all for a name it does not find.
  const parts = good.map((file) => ({ file, paths: [file.path, ...(file.oldPath === undefined ? [] : [file.oldPath])].filter((path) => has(now, path)) }))
    .filter(({ paths }) => paths.length)
  const filters = await withFilters(repo, parts.flatMap(({ paths }) => paths))
  const off = await disabledFilters(repo, false)
  if (!filters || typeof off === 'string') return 'failed'
  const repositories = await repositoriesAmong(repo, parts.flatMap(({ paths }) => paths))
  if (repositories.size && await ownFiltersBeforeTrust(repo.top)) for (const path of repositories) filters.add(path)
  const filtered: string[] = []
  const ready = parts.filter(({ file, paths }) => {
    if (paths.some((path) => now.clashing.has(path))) failed.push(file.path)
    else if (paths.some((path) => filters.has(path))) filtered.push(file.path)
    else return true
    return false
  })
  if (!ready.length) return { done: 0, failed, filtered }
  // One that cannot be read (another program holds it) keeps none of the others from being staged.
  const out = await gitIn(repo, [...NO_INDEX_HOOKS, ...off, 'add', '--ignore-errors', ...FROM_INPUT], WRITE_MS, pathspecs(ready.flatMap(({ paths }) => paths)))
  // It could not do them all: those still changed are the ones it left.
  const left = out.ok ? null : await changedNow(repo)
  if (!out.ok && !left) return 'failed'
  const undone = left ? ready.filter(({ paths }) => paths.some((path) => has(left, path))).map(({ file }) => file.path) : []
  return { done: ready.length - undone.length, failed: [...failed, ...undone], filtered }
}

/**
 * Puts the tracked files shown back as they are staged, and takes the new ones away: to the trash where
 * `trash` moves them there, or else for good. What is staged stays, and so does a file saved since the
 * person was asked.
 */
export async function discardChangeFiles(folder: unknown, files: unknown, trash?: (path: string) => Promise<void>): Promise<AtOnceResult | 'failed'> {
  const asked = askedFor(files)
  if (!asked || !folderOk(folder)) return 'failed'
  const repo = await repoOf(folder)
  if (!repo) return 'failed'
  const now = await changedNow(repo)
  if (!now) return 'failed'
  const failed: string[] = []
  const back: string[] = []
  const away: string[] = []
  const realFolder = foldersOf(repo)
  const stamps = new Map(asked.map((file) => [file.path, file.stamp]))
  const asAsked = async (path: string) => await stampOf(join(repo.top, path)) === stamps.get(path)
  for (const { path, untracked } of asked) {
    // Neither changed nor new any more: nothing is left to discard. New once shown as changed, or the
    // other way round, it is not what the person said yes to.
    if (!has(now, path)) {
      if (!indexPath(path)) failed.push(path)
      continue
    }
    const ok = indexPath(path) && untracked === now.fresh.has(path) && await realFolder(path) &&
      (untracked || (/^(?:100644|100755|120000)$/.test(now.tracked.get(path) ?? '') && !(await kindOf(join(repo.top, path)))?.isDirectory()))
    if (ok) (untracked ? away : back).push(path)
    else failed.push(path)
  }
  let done = 0
  let filtered: string[] = []
  if (back.length) {
    const filters = await withFilters(repo, back)
    const off = await disabledFilters(repo, true)
    if (!filters || typeof off === 'string') return 'failed'
    filtered = back.filter((path) => filters.has(path))
    const ready: string[] = []
    for (const path of back) {
      if (filters.has(path)) continue
      if (await asAsked(path)) ready.push(path)
      else failed.push(path)
    }
    if (ready.length) {
      // By name rather than by pattern: a file that cannot be written keeps none of the others from it.
      const out = await gitIn(repo, [...NO_INDEX_HOOKS, ...off, 'checkout-index', '--force', '--index', '--quiet', '-z', '--stdin'], WRITE_MS, list(ready))
      // Having failed at one, Git does not note that it wrote the others: it is to look at them again first.
      if (!out.ok) await gitIn(repo, [...NO_INDEX_HOOKS, ...off, 'update-index', '-q', '--refresh'], WRITE_MS)
      const left = out.ok ? null : await changedNow(repo)
      if (!out.ok && !left) return 'failed'
      const undone = left ? ready.filter((path) => has(left, path)) : []
      failed.push(...undone)
      done += ready.length - undone.length
    }
  }
  for (const path of away) {
    try {
      const file = join(repo.top, path)
      const found = await kindOf(file)
      if (!found || !(found.isFile() || found.isSymbolicLink()) || !(await asAsked(path))) throw new Error('not the file asked about')
      await (trash ?? unlink)(file)
      done++
    } catch {
      failed.push(path)
    }
  }
  return { done, failed, filtered }
}

const kindOf = (path: string) => lstat(path).catch(() => null)

/** Whether a path is reached through folders alone: a file or a link in the way leads elsewhere, or would be lost. */
function foldersOf(repo: Repo): (path: string) => Promise<boolean> {
  const known = new Map<string, Promise<'folder' | 'none' | 'other'>>()
  const look = (dir: string): Promise<'folder' | 'none' | 'other'> => {
    let answer = known.get(dir)
    if (!answer) {
      answer = (async () => {
        const up = dir.lastIndexOf('/')
        const above = up < 0 ? 'folder' : await look(dir.slice(0, up))
        if (above !== 'folder') return above
        const found = await kindOf(join(repo.top, dir))
        return !found ? 'none' : found.isDirectory() ? 'folder' : 'other'
      })()
      known.set(dir, answer)
    }
    return answer
  }
  return async (path) => {
    const at = path.lastIndexOf('/')
    return at < 0 || await look(path.slice(0, at)) !== 'other'
  }
}
