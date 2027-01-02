// What a session's folder has changed, read from git (see branchChanges in @oyakata/core):
// the changes not committed yet, and what its branch has committed since it left its base.
// Reading changes leaves the repository alone. Explicit stage and unstage actions update its
// index. Only folders of the app's own sessions are looked at.

import { lstat, readFile, stat, unlink } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { addedFile, insidePath, isHere, isNetworkPath, parseNumstat, parseUnifiedDiff, type BranchChanges, type BranchFile, type ChangeGroup } from '@oyakata/core'
import { replaceFile } from './fileInPlace'
import { HUNK_TEXT_MAX, indexedDiff, indexedHunkPatch, withoutHunk } from './indexedHunk'
import { selectedCommit } from './selectedCommit'
import { LeadsElsewhere, realInside, realPlace } from './drivePath'
import { readBoundedFile } from './readBoundedFile'
import { TRUST_FIRST } from './folderTrust'
import { ownFiltersBeforeTrust } from './repoFilters'
import { trustFirst } from './trustFirst'
import { git } from './worktrees'
import { clashed, marksToCommit, rememberMeant, withMarks } from './conflictMarks'
import type { ChangeConflict, ChangeContextRequest, ChangePatch, ComparisonCommit, ConflictVersion, ContinueResult, GitOperation, ImageChange, OperationResult, StageChangeResult, StageHunkResult } from '../shared/api'

/** A repository's folder (its top, or a worktree's) and its git folder. */
export interface Repo {
  top: string
  gitDir: string
}

/**
 * The repository a folder is in, found from its files alone: the nearest folder up with a `.git`
 * (a folder, or a worktree's file naming its git folder).
 */
export async function repoOf(folder: string): Promise<Repo | null> {
  // Another machine's folder (see place.ts) is no folder here: resolving it would read it as one below the app's own.
  if (!isHere(folder)) return null
  for (let dir = resolve(folder); ; ) {
    const dot = join(dir, '.git')
    try {
      const found = await lstat(dot)
      if (found.isDirectory()) return { top: dir, gitDir: dot }
      if (found.isFile()) {
        const named = /^gitdir:\s*(.+)$/m.exec(await readFile(dot, 'utf8'))
        return named ? { top: dir, gitDir: resolve(dir, named[1]!.trim()) } : null
      }
    } catch {
      // Not here: one folder up.
    }
    const up = dirname(dir)
    if (up === dir) return null
    dir = up
  }
}

/**
 * Runs git from outside the repository: a process working in a folder keeps it from being
 * deleted on Windows. Do not start while the app takes the worktree away (see removeWorktree).
 */
export function gitIn(repo: Repo, args: string[], timeout?: number, input?: string) {
  return git(tmpdir(), [`--git-dir=${repo.gitDir}`, `--work-tree=${repo.top}`, ...args], timeout, input,
    { about: repo.top, optional: true, localObjectsOnly: true })
}

/** A path as git takes it from outside the folder: from its top, and as it is (no patterns). */
export const pathspec = (p: string) => `:(top,literal)${p}`

/** A new file larger than this is counted and shown as one that cannot be read line by line. */
const NEW_FILE_MAX = 1024 * 1024
/** New files read to count their lines, in all, at one look; the rest show no count. */
export const NEW_FILES_READ_MAX = 8 * 1024 * 1024
/** New files listed at most. */
export const NEW_FILES_MAX = 500
const NONE: BranchChanges = { uncommitted: [], committed: [], base: null }

const toSlash = (p: string) => p.replace(/\\/g, '/')
export const sameFolder = (a: string, b: string) => (process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b))

/** The folders of the app's own sessions, the only ones looked at (set from the app's state). */
let sessionFolders: string[] = []
export function setSessionFolders(folders: readonly string[]): void {
  sessionFolders = folders.filter((f) => isAbsolute(f) && !isNetworkPath(f))
}

/** The repositories found in those folders that are in none themselves (see repositoriesInside.ts), by the folder. */
const insideFolders = new Map<string, string[]>()
export function noteRepositoriesInside(folder: string, repositories: readonly string[]): void {
  if (repositories.length) insideFolders.set(folder, [...repositories])
  else insideFolders.delete(folder)
}

/** Whether the result of path.relative stays at or below its starting folder. */
export function staysInsideFolder(path: string): boolean {
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
}

/** The session's folder a path is in (the innermost), or null for a path in none of them. */
export function sessionFolderHolding(path: string): string | null {
  if (!isAbsolute(path) || isNetworkPath(path)) return null
  const inside = sessionFolders.filter((f) => {
    const rel = relative(f, path)
    return rel !== '' && staysInsideFolder(rel)
  })
  return inside.sort((a, b) => b.length - a.length)[0] ?? null
}

/**
 * A file as its session names it. A shell or an agent may name a session's folder by where it really
 * is, when it was opened through a link; the app goes by the name it was opened with. `path` itself
 * when it is in no session's folder either way. `only`: the one session's folder it may be in.
 */
export async function asSessionNames(path: string, only?: string): Promise<string> {
  if (only === undefined ? sessionFolderHolding(path) : staysInsideFolder(relative(only, path))) return path
  // Its folder only: a file that is a link itself keeps its name, and is looked at as one when it is read.
  const real = await realPlace(dirname(path)).catch(() => null)
  if (!real) return path
  const named = await Promise.all((only === undefined ? sessionFolders : [only]).map(async (folder) => {
    const root = await realPlace(folder).catch(() => null)
    const inside = root === null ? null : relative(root, real)
    return inside !== null && staysInsideFolder(inside) ? { depth: root!.length, path: join(folder, inside, basename(path)) } : null
  }))
  return named.filter((n) => n !== null).sort((a, b) => b.depth - a.depth)[0]?.path ?? path
}

/** Whether a folder is one the app may read changes of: a session's own, or a repository found in it, on this computer. */
export function folderOk(folder: unknown): folder is string {
  return typeof folder === 'string' && isAbsolute(folder) && !isNetworkPath(folder) &&
    sessionFolders.some((f) => sameFolder(f, folder) || insideFolders.get(f)?.some((inside) => sameFolder(inside, folder)))
}

export function indexPath(path: unknown): path is string {
  return typeof path === 'string' && insidePath(path) && (process.platform !== 'win32' || !/[\\:]/.test(path)) &&
    path.split('/').every((part) => part && part !== '.' && part.toLowerCase() !== '.git')
}

// Escape the last character as well as any metacharacters. A literal pathspec can match
// descendants after a file becomes a directory, whereas this matches only the file itself.
export const exactIndexPathspec = (file: string, ignoreCase = false) =>
  `:(top,glob${ignoreCase ? ',icase' : ''})${file.replace(/[\\*?\[]|.$/gsu, '\\$&')}`
/** Those of the paths that are a folder here: a repository of its own, a submodule as a rule. */
export async function repositoriesAmong(repo: Repo, paths: readonly string[]): Promise<Set<string>> {
  const folders = await Promise.all(paths.map((path) => lstat(join(repo.top, path)).then((found) => found.isDirectory(), () => false)))
  return new Set(paths.filter((_, i) => folders[i]))
}
export const NO_INDEX_HOOKS = ['-c', 'core.hooksPath=/dev/null']

async function indexFilterOptions(repo: Repo, paths: string[], checkout = false): Promise<string[] | 'filtered' | 'failed'> {
  const attrs = await gitIn(repo, ['check-attr', '-z', '--stdin', 'filter'], undefined, paths.join('\0') + '\0')
  if (!attrs.ok) return 'failed'
  if (attrs.out.split('\0').some((value, i) => i % 3 === 2 && value !== 'unspecified' && value !== 'unset')) return 'filtered'
  if (!checkout && (await repositoriesAmong(repo, paths)).size && await ownFiltersBeforeTrust(repo.top)) return 'filtered'
  return disabledFilters(repo, checkout)
}

// A newly selected driver fails conversion instead of executing a configured program.
export async function disabledFilters(repo: Repo, checkout: boolean): Promise<string[] | 'failed'> {
  const config = await gitIn(repo, ['config', '--null', '--list', '--name-only'])
  if (!config.ok) return 'failed'
  const drivers = new Set(config.out.split('\0').flatMap((key) => {
    const driver = /^(filter\..+)\.(?:clean|smudge|process)$/s.exec(key)?.[1]
    return driver ? [driver] : []
  }))
  return [...drivers].flatMap((driver) => ['-c', `${driver}.${checkout ? 'smudge' : 'clean'}=`, '-c', `${driver}.process=`, '-c', `${driver}.required=true`])
}

/** Update just the named file in the index, with both sides in the same operation for a rename. */
/** `withMarksToo`: the person said to stage it with the conflict markers left in it. */
export async function stageChangeFile(folder: unknown, stage: unknown, path: unknown, oldPath: unknown, withMarksToo?: unknown): Promise<StageChangeResult> {
  if (!folderOk(folder) || typeof stage !== 'boolean' || !indexPath(path)) return 'failed'
  if (oldPath !== undefined && (!indexPath(oldPath) || oldPath === path)) return 'failed'
  const repo = await repoOf(folder)
  if (!repo) return 'failed'
  const paths = oldPath ? [oldPath, path] : [path]
  const filters = stage ? await indexFilterOptions(repo, paths) : []
  if (typeof filters === 'string') return filters
  const clashing = (await clashed(repo)).now
  // Taking a file that clashes back out of the index would drop its sides, and with them the clash.
  if (!stage && paths.some((path) => clashing.includes(path))) return 'failed'
  const marked = stage && clashing.includes(path) && (await withMarks(repo, [path])).length > 0
  if (marked && withMarksToo !== true) return 'marks'
  const outcome = await gitIn(repo, [...NO_INDEX_HOOKS, ...filters, ...(stage ? ['add'] : ['reset', '--no-refresh']),
    '--', ...paths.map((path) => exactIndexPathspec(path))])
  if (outcome.ok && marked) await rememberMeant(repo, path)
  return outcome.ok ? 'ok' : 'failed'
}

/** Which writing of a file this is: another one after it is saved again. */
export async function stampOf(file: string): Promise<string> {
  const now = await lstat(file, { bigint: true }).catch(() => null)
  return now ? `${now.mtimeNs}:${now.size}` : 'none'
}

/** That of each file the person is about to be asked about, to be given back with a yes. */
export async function changeStamps(folder: unknown, paths: unknown): Promise<string[]> {
  if (!folderOk(folder) || !Array.isArray(paths)) return []
  const repo = await repoOf(folder)
  if (!repo) return []
  const stamps: string[] = []
  for (const path of paths as unknown[]) stamps.push(indexPath(path) ? await stampOf(join(repo.top, path)) : 'none')
  return stamps
}

/** Restores just this unstaged file from the index, or removes the confirmed untracked file: to the trash where `trash` moves it there, or else for good. Only while it is the writing asked about (`stamp`). */
export async function discardChangeFile(folder: unknown, path: unknown, untracked: unknown, stamp: unknown, trash?: (path: string) => Promise<void>): Promise<OperationResult> {
  if (!folderOk(folder) || !indexPath(path) || typeof untracked !== 'boolean' || typeof stamp !== 'string') return 'failed'
  const repo = await repoOf(folder)
  if (!repo) return 'failed'
  try {
    const file = join(repo.top, path)
    // Its folder before itself: a link on the way is not gone through to another computer.
    const away = await realInside(repo.top, dirname(file)).then(() => false, (error) => {
      if (error.code === 'ENOENT') return false
      if (error instanceof LeadsElsewhere) return true
      throw error
    })
    if (away) return 'stale'
    const metadata = await lstat(file).catch((error) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (metadata?.isDirectory()) return 'stale'
    const selector = exactIndexPathspec(path)
    if (untracked) {
      if (!metadata || (!metadata.isFile() && !metadata.isSymbolicLink())) return 'stale'
      const [root, parent] = await realInside(repo.top, dirname(file))
      if (!sameFolder(parent, resolve(root, dirname(path)))) return 'stale'
      const current = await newFiles(repo, selector)
      if (!current?.includes(path) || await stampOf(file) !== stamp) return 'stale'
      await (trash ?? unlink)(file)
      return 'ok'
    }
    const filters = await indexFilterOptions(repo, [path], true)
    if (typeof filters === 'string') return filters
    const diff = await gitIn(repo, ['-c', 'diff.autoRefreshIndex=false', 'diff', '--name-only', '-z', '--diff-filter=MDT', '--no-renames', '--no-ext-diff', '--no-textconv', '--', selector])
    if (!diff.ok || !diff.out.split('\0').includes(path)) return 'stale'
    const index = await gitIn(repo, ['ls-files', '--stage', '-z', '--', selector])
    if (!index.ok || !/^(100(?:644|755)|120000) [0-9a-f]{40,64} 0\t/.test(index.out) ||
      index.out.slice(index.out.indexOf('\t') + 1) !== path + '\0' || await stampOf(file) !== stamp) return 'stale'
    return (await gitIn(repo, [...NO_INDEX_HOOKS, ...filters, 'restore', '--worktree', '--', selector])).ok ? 'ok' : 'failed'
  } catch {
    return 'failed'
  }
}

/** The files a `diff --cached --raw -z` marks U: those Git calls unmerged. */
function namedUnmerged(raw: string): string[] {
  const parts = raw.split('\0')
  return [...new Set(parts.flatMap((part, i) => part.startsWith(':') && part.endsWith(' U') ? [parts[i + 1] ?? ''] : []).filter(indexPath))]
}

/** The files Git calls unmerged; null when it cannot be read. */
async function unmergedPaths(repo: Repo): Promise<string[] | null> {
  const found = await gitIn(repo, ['ls-files', '--unmerged', '-z'])
  return found.ok ? [...new Set(found.out.split('\0').flatMap((row) => {
    const separator = row.indexOf('\t')
    return separator >= 0 ? [row.slice(separator + 1)] : []
  }).filter(indexPath))] : null
}

async function operationOf(repo: Repo): Promise<Omit<GitOperation, 'conflicts'> | null> {
  const read = async (file: string) => {
    try {
      const path = join(repo.gitDir, file)
      if (!(await lstat(path)).isFile()) return null
      return (await readBoundedFile(path, 8192))?.toString('utf8').trim() || null
    } catch {
      return null
    }
  }
  for (const dir of ['rebase-merge', 'rebase-apply']) {
    const onto = await read(dir + '/onto')
    const orig = onto && await read(dir + '/orig-head')
    if (onto && orig && OBJECT_ID.test(onto) && OBJECT_ID.test(orig)) {
      const step = await read(dir + '/msgnum') ?? await read(dir + '/next')
      return { kind: 'rebase', token: createHash('sha256').update(JSON.stringify([dir, onto, orig, step])).digest('hex') }
    }
  }
  const merge = await read('MERGE_HEAD')
  const start = merge && await read('ORIG_HEAD')
  return merge && start ? { kind: 'merge', token: createHash('sha256').update(merge + '\n' + start).digest('hex') } : null
}

export async function gitOperation(folder: unknown): Promise<GitOperation | null> {
  const repo = folderOk(folder) && await repoOf(folder)
  if (!repo) return null
  const operation = await operationOf(repo)
  if (!operation) return null
  return { ...operation, conflicts: (await unmergedPaths(repo) ?? []).slice(0, 100) }
}

export async function abortGitOperation(folder: unknown, kind: unknown, token: unknown): Promise<OperationResult> {
  if (!folderOk(folder) || (kind !== 'merge' && kind !== 'rebase') || typeof token !== 'string') return 'failed'
  const repo = await repoOf(folder)
  if (!repo) return 'failed'
  if (await ownFiltersBeforeTrust(repo.top)) return 'filtered'
  const filters = await disabledFilters(repo, true)
  if (filters === 'failed') return filters
  const current = await operationOf(repo)
  if (current?.kind !== kind || current.token !== token) return 'stale'
  const result = await gitIn(repo, [...NO_INDEX_HOOKS, ...filters, kind, '--abort'])
  return result.ok ? 'ok' : /required filter|external filter/i.test(result.err) ? 'filtered' : 'failed'
}

/**
 * Carries the merge or rebase on once its conflicts are staged, as `--continue` does in a terminal.
 * Files staged with conflict markers left are named instead, unless `withMarksToo`.
 */
export async function continueGitOperation(folder: unknown, kind: unknown, token: unknown, withMarksToo?: unknown): Promise<ContinueResult> {
  if (!folderOk(folder) || (kind !== 'merge' && kind !== 'rebase') || typeof token !== 'string') return 'failed'
  const repo = await repoOf(folder)
  if (!repo) return 'failed'
  const asked = await trustFirst(repo.top)
  if (asked) return { trust: asked.trust }
  const filters = await disabledFilters(repo, true)
  if (filters === 'failed') return filters
  const found = await gitOperation(folder)
  if (found?.kind !== kind || found.token !== token || found.conflicts.length) return 'stale'
  const marks = withMarksToo === true ? [] : await marksToCommit(repo)
  if (marks.length) return { marks }
  // The configured hooks stay, as for a commit, and Git's own message is taken without an editor.
  const result = await git(repo.top, [`--git-dir=${repo.gitDir}`, `--work-tree=${repo.top}`, ...filters, kind, '--continue'],
    120_000, undefined, { localObjectsOnly: true, env: { GIT_EDITOR: 'true' } })
  if (result.ok) return 'ok'
  // A rebase that stops at the next commit's conflicts has still gone on.
  if ((await operationOf(repo))?.token !== token) return 'ok'
  return /required filter|external filter/i.test(result.err) ? 'filtered' : 'failed'
}

type IndexDiffScope = 'staged' | 'unstaged'

function indexDiffArgs(scope: IndexDiffScope, path: string): string[] {
  return ['diff', '--full-index', '--no-renames', '--no-relative', '--src-prefix=a/', '--dst-prefix=b/',
    '--no-color', '--no-ext-diff', '--no-textconv', '-U3', ...uncommittedArgs(scope), '--', exactIndexPathspec(path)]
}

/** Use the same immutable index preimage for eligibility and for the actual update. */
async function hunkPreimage(repo: Repo, scope: IndexDiffScope, diff: { before: string; after: string }): Promise<string | 'too-large' | null> {
  const blob = scope === 'staged' ? diff.after : diff.before
  const size = await gitIn(repo, ['cat-file', '-s', blob])
  if (!size.ok || !/^\d+$/.test(size.out.trim())) return null
  return Number(size.out.trim()) > HUNK_TEXT_MAX ? 'too-large' : blob
}

export async function stageDiffHunk(folder: unknown, scope: unknown, path: unknown, revision: unknown, hunk: unknown): Promise<StageHunkResult> {
  if (!folderOk(folder) || (scope !== 'staged' && scope !== 'unstaged') || !indexPath(path) ||
    typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision) || typeof hunk !== 'number' || !Number.isSafeInteger(hunk) || hunk < 0) return 'failed'
  const repo = await repoOf(folder)
  if (!repo) return 'failed'
  const filters = scope === 'unstaged' ? await indexFilterOptions(repo, [path]) : []
  if (typeof filters === 'string') return filters
  const args = [...filters, ...indexDiffArgs(scope, path)]
  const raw = await gitIn(repo, args)
  const diff = raw.ok ? indexedDiff(raw.out) : null
  if (!diff || diff.revision !== revision || hunk >= diff.hunks.length) return 'stale'
  const blob = await hunkPreimage(repo, scope, diff)
  if (blob === 'too-large') return blob
  if (!blob) return 'failed'
  const indexText = await gitIn(repo, ['cat-file', 'blob', blob])
  const patch = indexText.ok ? indexedHunkPatch(diff, indexText.out, hunk, scope === 'staged') : null
  if (!patch) return 'failed'
  // Check the working side again after forming the patch. Git then locks the index and
  // requires the entire index preimage, so it cannot apply a hunk shifted by another writer.
  const current = await gitIn(repo, args)
  if (!current.ok || current.out !== raw.out) return 'stale'
  const applied = await gitIn(repo, [...NO_INDEX_HOOKS, '-c', 'apply.ignoreWhitespace=no',
    'apply', '--cached', '--whitespace=nowarn', '-'], undefined, patch)
  return applied.ok ? 'ok' : 'stale'
}

/**
 * Takes one unstaged hunk of the displayed revision out of the file, leaving its other lines, byte for
 * byte, and the index as they are. The file is written only while it is the one the hunk was found in.
 */
export async function discardDiffHunk(folder: unknown, path: unknown, revision: unknown, hunk: unknown): Promise<StageHunkResult> {
  if (!folderOk(folder) || !indexPath(path) || typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision) ||
    typeof hunk !== 'number' || !Number.isSafeInteger(hunk) || hunk < 0) return 'failed'
  const repo = await repoOf(folder)
  if (!repo) return 'failed'
  try {
    const filters = await indexFilterOptions(repo, [path])
    if (typeof filters === 'string') return filters
    const file = join(repo.top, path)
    // Not through a link on the way: that file is another one than Git's.
    const [root, parent] = await realInside(repo.top, dirname(file))
    if (!sameFolder(parent, resolve(root, dirname(path))) || !(await lstat(file)).isFile()) return 'stale'
    const text = await readBoundedFile(file, HUNK_TEXT_MAX)
    if (!text) return 'too-large'
    // Read after the file: a file written in between is not the one compared.
    const raw = await gitIn(repo, [...filters, ...indexDiffArgs('unstaged', path)])
    const diff = raw.ok ? indexedDiff(raw.out) : null
    if (!diff || diff.revision !== revision || !diff.hunks[hunk]) return 'stale'
    // How its lines end where the file as it is does not say: as Git would write what is staged.
    const smudge = await disabledFilters(repo, true)
    if (typeof smudge === 'string') return 'failed'
    // Unlike other commands, this one finds the attributes only from the top of the folder.
    const staged = await git(tmpdir(), ['-C', repo.top, `--git-dir=${repo.gitDir}`, `--work-tree=${repo.top}`, ...smudge, 'cat-file', '--filters', `--path=${path}`, diff.before], undefined, undefined,
      { about: repo.top, optional: true, localObjectsOnly: true, base64Limit: HUNK_TEXT_MAX * 4 })
    if (!staged.ok) return 'failed'
    const kept = withoutHunk(text, diff.hunks[hunk], Buffer.from(staged.out, 'base64'))
    if (!kept) return 'failed'
    return (await replaceFile(file, kept, text)) === 'written' ? 'ok' : 'stale'
  } catch (error) {
    return error instanceof LeadsElsewhere || (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'stale' : 'failed'
  }
}

/** Only local references can be chosen as an alternate base. List them independently of remotes. */
export async function comparisonBranches(folder: unknown): Promise<string[]> {
  if (!folderOk(folder)) return []
  const repo = await repoOf(folder)
  if (!repo) return []
  const found = await gitIn(repo, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:strip=2)', 'refs/heads'], 10_000)
  return found.ok ? found.out.split(/\r?\n/).filter(Boolean) : []
}

const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const RECENT_COMMITS_MAX = 50

export async function comparisonCommits(folder: unknown): Promise<ComparisonCommit[]> {
  if (!folderOk(folder)) return []
  const repo = await repoOf(folder)
  if (!repo) return []
  const found = await gitIn(repo, ['log', `--max-count=${RECENT_COMMITS_MAX}`, '--format=%H%x00%<(96,trunc)%s',
    '--no-show-signature', '--no-notes', '--encoding=UTF-8', '-z', 'HEAD', '--'], 10_000)
  if (!found.ok) return []
  const fields = found.out.split('\0')
  const commits: ComparisonCommit[] = []
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [id, subject] = [fields[i]!, fields[i + 1]!]
    if (OBJECT_ID.test(id)) commits.push({ id, subject: subject.trim() })
  }
  return commits
}

/**
 * The branch the committed changes are counted from: the remote's default branch as already
 * known here (`origin/main`), else a local main or master (a repository with no remote).
 * Nothing is fetched.
 */
async function baseOf(repo: Repo): Promise<string | null> {
  const noted = await gitIn(repo, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], 10_000)
  if (noted.ok && noted.out.trim().startsWith('origin/')) return noted.out.trim()
  for (const ref of ['refs/remotes/origin/main', 'refs/remotes/origin/master', 'refs/heads/main', 'refs/heads/master']) {
    if ((await gitIn(repo, ['rev-parse', '--verify', '--quiet', ref], 10_000)).ok) return ref.replace(/^refs\/(remotes|heads)\//, '')
  }
  return null
}

/** Where the branch left its base: the commit both have, or null (none, or a shallow clone without it). */
async function mergeBaseOf(repo: Repo, base: string): Promise<string | null> {
  const found = await gitIn(repo, ['merge-base', base, 'HEAD'], 10_000)
  const sha = found.out.trim()
  return found.ok && OBJECT_ID.test(sha) ? sha : null
}

interface CommittedRange { label: string; before: string | null; after: string; selectedCommit?: BranchChanges['selectedCommit'] }

/** A named comparison uses an exact local branch, resolved to an object ID before comparing. */
async function comparisonBase(repo: Repo, branch?: unknown): Promise<CommittedRange | null> {
  if (branch === undefined) {
    const base = await baseOf(repo)
    const ancestor = base && await mergeBaseOf(repo, base)
    return base && ancestor ? { label: base, before: ancestor, after: 'HEAD' } : null
  }
  if (typeof branch !== 'string' || !branch || branch.length > 1024 || branch.includes('\0')) return null
  const ref = await gitIn(repo, ['show-ref', '--verify', '--hash', '--', `refs/heads/${branch}`], 10_000)
  const id = ref.out.trim()
  if (!ref.ok || !OBJECT_ID.test(id)) return null
  const ancestor = await mergeBaseOf(repo, id)
  return ancestor ? { label: branch, before: ancestor, after: 'HEAD' } : null
}

export async function committedRange(repo: Repo, comparison: unknown): Promise<CommittedRange | null> {
  if (!comparison || typeof comparison !== 'object' || !('commit' in comparison)) return comparisonBase(repo, comparison)
  const { commit } = comparison
  if (typeof commit !== 'string' || !OBJECT_ID.test(commit)) return null
  // The raw header retains the first parent even in a shallow clone, so a missing parent
  // cannot be mistaken for a root commit.
  const object = await gitIn(repo, ['cat-file', '--batch'], 10_000, `${commit}\n`)
  const header = object.out.split('\n\n', 1)[0]
  if (!object.ok || !header?.startsWith(`${commit} commit `)) return null
  if ('since' in comparison && comparison.since === true) return { label: commit, before: commit, after: 'HEAD' }
  const firstParent = /^parent ([0-9a-f]{40}|[0-9a-f]{64})$/m.exec(header)?.[1] ?? null
  return { label: commit, before: firstParent, after: commit, selectedCommit: selectedCommit(object.out) }
}

export function committedDiff(range: CommittedRange, options: string[], paths: string[] = []): string[] {
  const diff = range.before === null ? ['diff-tree', '--root', '-r', '--no-commit-id'] : ['diff']
  const refs = range.before === null ? [range.after] : [range.before, range.after]
  return [...diff, ...options, '-M', '--no-color', '--no-ext-diff', '--no-textconv', ...refs, '--', ...paths]
}

async function committedChanges(repo: Repo, comparison?: unknown): Promise<Pick<BranchChanges, 'committed' | 'base' | 'unread' | 'selectedCommit'>> {
  const range = await committedRange(repo, comparison)
  if (!range) return { committed: [], base: null }
  const out = await gitIn(repo, committedDiff(range, ['--raw', '--numstat', '-z']))
  if (!out.ok) return { committed: [], base: null, unread: true }
  return { committed: parseNumstat(out.out), base: range.label, ...(range.selectedCommit && { selectedCommit: range.selectedCommit }) }
}

/**
 * A new file's text, when it is a plain file in the folder that can be read line by line;
 * 'binary' for one that is not text, and null for one not read (too large, a link, gone).
 */
export async function newFileText(root: string, path: string): Promise<string | 'binary' | null> {
  if (!insidePath(path)) return null
  const file = join(root, path)
  try {
    // Never through a link: it could point anywhere.
    await realInside(root, dirname(file))
    const found = await lstat(file)
    if (!found.isFile() || found.size > NEW_FILE_MAX) return null
    const [top, real] = await realInside(root, file)
    const inside = relative(top, real)
    if (!inside || !staysInsideFolder(inside)) return null
    const data = await readFile(real)
    return data.includes(0) ? 'binary' : data.toString('utf8')
  } catch {
    return null
  }
}

/** The new files git does not know yet (not ignored ones), as git lists them. */
async function newFiles(repo: Repo, selector?: string): Promise<string[] | null> {
  const out = await gitIn(repo, ['ls-files', '--others', '--exclude-standard', '-z', ...(selector ? ['--', selector] : [])])
  return out.ok ? out.out.split('\0').filter(Boolean) : null
}

/**
 * The same new files as newFiles(), for the whole folder, read with `status` in one pass. On a
 * repository of 100,000 files it took a half to a third of the time `ls-files --others` took
 * (measured on two computers), and the Changes list asks for it on every refresh.
 */
export async function allNewFiles(repo: Repo): Promise<string[] | null> {
  const out = await gitIn(repo, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--ignore-submodules=all'])
  if (!out.ok) return null
  return out.out.split('\0').filter((entry) => entry.startsWith('?? ')).map((entry) => entry.slice(3))
}

export function uncommittedArgs(scope: unknown): string[] {
  // With no HEAD yet, Git compares the index with the empty tree.
  if (scope === 'staged') return ['--cached']
  return scope === 'unstaged' ? [] : ['HEAD']
}

/**
 * What goes before `diff` for a submodule with nothing but new files in it to be listed too, as
 * `status` lists it: `diff` leaves it out by itself. What the person, or the repository for one of
 * its submodules, set to be left out stays so.
 */
export async function newInSubmodules(repo: Repo): Promise<string[]> {
  if (!await stat(join(repo.top, '.gitmodules')).catch(() => null)) return []
  const chosen = await gitIn(repo, ['config', '--get', 'diff.ignoreSubmodules'], 10_000)
  return !chosen.ok && chosen.code === 1 ? ['-c', 'diff.ignoreSubmodules=none'] : []
}

/** Look up one requested path, without enumerating the Changes list or its untracked-file limit. */
export async function uncommittedFile(repo: Repo, path: string, scope: IndexDiffScope): Promise<BranchFile | null | undefined> {
  if (!indexPath(path)) return null
  const selector = exactIndexPathspec(path, process.platform === 'win32')
  const matches = (candidate: string) => sameFolder(join(repo.top, candidate), join(repo.top, path))
  const tracked = await gitIn(repo, ['diff', '--raw', '--numstat', '-z', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv',
    ...uncommittedArgs(scope), '--', selector])
  if (!tracked.ok) return undefined
  const file = parseNumstat(tracked.out).find((entry) => matches(entry.path))
  if (file || scope === 'staged') return file ?? null
  const untracked = await newFiles(repo, selector)
  if (!untracked) return undefined
  const found = untracked.find(matches)
  return found ? describeNewFile(found, await newFileText(repo.top, found)) : null
}

export function describeNewFile(path: string, text: string | null): BranchFile {
  const file: BranchFile = { path, added: 0, removed: 0, untracked: true }
  if (text === 'binary') file.binary = true
  else if (text === null) file.uncounted = true
  else file.added = text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
  return file
}

/** The branch checked out in a folder; undefined when HEAD is detached or it is in no repository. */
export async function checkedOutBranch(folder: unknown): Promise<string | undefined> {
  if (!folderOk(folder)) return undefined
  const repo = await repoOf(folder)
  if (!repo) return undefined
  const ref = await gitIn(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD'], 10_000)
  return ref.ok ? ref.out.trim() : undefined
}

/**
 * When the index and HEAD were last written. Read from the files, so Git is not run for it; and the
 * app's own reads do not write them (see SAFE_GIT).
 */
async function gitStamp(repo: Repo): Promise<string> {
  if (isNetworkPath(repo.gitDir)) return ''
  return (await Promise.all(['index', 'HEAD', 'logs/HEAD'].map((name) => stat(join(repo.gitDir, name)).then((s) => `${s.mtimeMs}:${s.size}`, () => '')))).join()
}

/** The changes of a session's folder. None outside git, marked so; marked unread when the folder or git cannot tell. */
export async function branchChanges(folder: unknown, scope?: unknown, comparison?: unknown): Promise<BranchChanges> {
  // A folder named by its share is not looked at (see isNetworkPath): that says nothing of its changes.
  if (typeof folder === 'string' && isHere(folder) && isNetworkPath(folder)) return { ...NONE, unread: true }
  if (!folderOk(folder)) return NONE
  // Gone: looking up from it would find a repository around it, and tell its changes as these.
  if (!(await stat(folder).catch(() => null))) return { ...NONE, unread: true }
  const repo = await repoOf(folder)
  if (!repo) return { ...NONE, outside: true }
  if (comparison !== undefined) return { uncommitted: [], ...await committedChanges(repo, comparison) }
  // Only the whole is marked: it is read in several steps, and what is staged and not is read beside it.
  const stamp = scope === 'staged' || scope === 'unstaged' ? null : await gitStamp(repo)
  const head = await gitIn(repo, ['rev-parse', '--verify', '--quiet', 'HEAD'], 10_000)
  // Status 1 is "no commit yet"; any other failure says nothing, and comparing with nothing would list every file as new.
  if (!head.ok && head.code !== 1) return { ...NONE, unread: true }
  const compare = !head.ok && scope !== 'staged' && scope !== 'unstaged'
    ? await emptyComparison(repo) : uncommittedArgs(scope)
  const inside = scope === 'staged' ? [] : await newInSubmodules(repo)
  const [tracked, untracked, committed] = await Promise.all([
    gitIn(repo, [...inside, 'diff', '--raw', '--numstat', '-z', '-M', '--no-color', '--no-ext-diff', '--no-textconv', ...compare, '--']),
    scope === 'staged' ? null : allNewFiles(repo),
    // What is staged or not is asked for beside the whole, which tells what is committed.
    scope === 'staged' || scope === 'unstaged' ? { committed: [], base: null, unread: undefined } : committedChanges(repo),
  ])
  const uncommitted: BranchFile[] = tracked.ok ? parseNumstat(tracked.out) : []
  let read = 0
  for (const path of (untracked ?? []).slice(0, NEW_FILES_MAX)) {
    const text = read < NEW_FILES_READ_MAX ? await newFileText(repo.top, path) : null
    if (text !== null && text !== 'binary') read += text.length
    uncommitted.push(describeNewFile(path, text))
  }
  const unread = !tracked.ok || (scope !== 'staged' && !untracked) || committed.unread
  // The staged diff names them itself, so no other read of Git holds that list up.
  const conflicts = scope === 'staged' && tracked.ok ? namedUnmerged(tracked.out) : undefined
  const moved = stamp !== null && stamp !== await gitStamp(repo)
  return { uncommitted, ...committed, ...(moved ? { moved: true as const } : {}), ...(conflicts ? { conflicts } : {}), ...((untracked?.length ?? 0) > NEW_FILES_MAX ? { more: true as const } : {}), ...(unread ? { unread: true as const } : {}),
    ...(tracked.partial || tracked.err === TRUST_FIRST ? { untrusted: true as const } : {}) }
}

const CONTEXT_BATCH = 50

/** Read only the original blob of the exact diff; it cannot change while we count or reveal lines. */
async function withUnchangedLines(repo: Repo, patch: ChangePatch | null, diff: ReturnType<typeof indexedDiff>, request: unknown): Promise<ChangePatch | null> {
  const fallback = request === undefined ? patch : null
  if (!patch || !diff || patch.lines.filter((line) => line.kind === 'add' || line.kind === 'del').length !== patch.added + patch.removed) return fallback
  const asked = request as Partial<ChangeContextRequest> | null | undefined
  if (request !== undefined && asked?.revision !== diff.revision) return null
  const size = await gitIn(repo, ['cat-file', '-s', diff.before])
  if (!size.ok || !/^\d+$/.test(size.out.trim()) || Number(size.out.trim()) > HUNK_TEXT_MAX) return fallback
  const original = await gitIn(repo, ['cat-file', 'blob', diff.before])
  if (!original.ok || /[\0\uFFFD]/.test(original.out)) return fallback
  const text = original.out.split('\n')
  if (text.at(-1) === '') text.pop()
  const gaps: { row: number; count: number; old: number; next: number }[] = []
  let old = 0
  let next = 0
  for (const [row, line] of patch.lines.entries()) {
    if (line.oldNo !== undefined && line.newNo !== undefined) {
      const count = line.oldNo - old - 1
      if (count > 0 && count === line.newNo - next - 1) {
        gaps.push({ row: patch.lines[row - 1]?.kind === 'gap' ? row - 1 : row, count, old: old + 1, next: next + 1 })
      }
    }
    old = line.oldNo ?? old
    next = line.newNo ?? next
  }
  if (text.length > old) gaps.push({ row: patch.lines.length, count: text.length - old, old: old + 1, next: next + 1 })
  if (request === undefined) {
    if (!gaps.length) return patch
    return { ...patch, unchanged: { revision: diff.revision, gaps: gaps.map(({ row, count }) => ({ row, count })) } }
  }
  if (!asked || typeof asked.shown !== 'number' || !Number.isSafeInteger(asked.shown) || asked.shown < 0) return null
  const gap = gaps.find((candidate) => candidate.row === asked.row)
  if (!gap || asked.shown >= gap.count) return null
  const length = Math.min(gap.count - asked.shown, CONTEXT_BATCH)
  // In the first gap, reveal the lines closest to the hunk first.
  const offset = gap.row === 0 ? gap.count - asked.shown - length : asked.shown
  const oldStart = gap.old + offset
  const newStart = gap.next + offset
  return { ...patch, revealed: text.slice(oldStart - 1, oldStart - 1 + length).map((line, i) => ({
    kind: 'ctx', text: line.replace(/\r$/, ''), oldNo: oldStart + i, newNo: newStart + i,
  })) }
}

/** The empty tree is known to Git in both SHA-1 and SHA-256 repositories. */
export async function emptyComparison(repo: Repo): Promise<string[]> {
  const tree = await gitIn(repo, ['hash-object', '-t', 'tree', '--stdin'], 10_000, '')
  return tree.ok && OBJECT_ID.test(tree.out.trim()) ? [tree.out.trim()] : ['--cached']
}

/** One file's change in one of the groups, as lines; null when it cannot be shown line by line. */
export async function changeDiff(folder: unknown, group: unknown, path: unknown, oldPath?: unknown, scope?: unknown, comparison?: unknown, context?: unknown): Promise<ChangePatch | null> {
  if (!folderOk(folder) || (group !== 'uncommitted' && group !== 'committed') || typeof path !== 'string' || !insidePath(path)) return null
  if (oldPath !== undefined && (typeof oldPath !== 'string' || !insidePath(oldPath))) return null
  const repo = await repoOf(folder)
  if (!repo) return null
  const paths = (oldPath ? [oldPath, path] : [path]).map(pathspec)
  if ((group as ChangeGroup) === 'committed') {
    const range = await committedRange(repo, comparison)
    if (!range) return null
    const out = await gitIn(repo, committedDiff(range, ['--full-index', '-U3', '-p'], paths))
    return out.ok ? withUnchangedLines(repo, parseUnifiedDiff(out.out), indexedDiff(out.out), context) : null
  }
  if (scope !== 'staged' && indexPath(path)) {
    // A new file git does not know yet: read only one git lists as such (not an ignored one).
    const known = await newFiles(repo, exactIndexPathspec(path))
    if (known?.includes(path)) {
      if (context !== undefined) return null
      const text = await newFileText(repo.top, path)
      return text === null || text === 'binary' ? null : addedFile(text)
    }
  }
  const indexScope = oldPath === undefined && indexPath(path) && (scope === 'staged' || scope === 'unstaged') ? scope : null
  const diffArgs = ['diff', '-M', '--full-index', '--no-color', '--no-ext-diff', '--no-textconv', '-U3']
  let out = await gitIn(repo, indexScope ? indexDiffArgs(indexScope, path)
    : [...diffArgs, ...uncommittedArgs(scope), '--', ...paths])
  if (!out.ok && !indexScope && !(await gitIn(repo, ['rev-parse', '--verify', '--quiet', 'HEAD'], 10_000)).ok) {
    out = await gitIn(repo, [...diffArgs, ...await emptyComparison(repo), '--', ...paths])
  }
  if (!out.ok) return null
  const diff = indexedDiff(out.out)
  const patch = await withUnchangedLines(repo, parseUnifiedDiff(out.out), diff, context)
  if (!patch || !indexScope || context !== undefined) return patch
  if (!diff) return patch
  const preimage = await hunkPreimage(repo, indexScope, diff)
  return preimage === 'too-large' ? { ...patch, hunkTooLarge: true }
    : preimage ? { ...patch, hunkRevision: diff.revision } : patch
}

const CONFLICT_TEXT_MAX = 128 * 1024

/** Read the three unmerged index entries, which remain separate even if the working file is edited. */
export async function changeConflict(folder: unknown, path: unknown): Promise<ChangeConflict | null> {
  if (!folderOk(folder) || !indexPath(path)) return null
  const repo = await repoOf(folder)
  if (!repo) return null
  const listed = await gitIn(repo, ['ls-files', '--unmerged', '-z', '--', pathspec(path)])
  if (!listed.ok || !listed.out) return null
  const entries = new Map<string, { mode: string; id: string }>()
  for (const row of listed.out.split('\0')) {
    const separator = row.indexOf('\t')
    if (separator < 0 || row.slice(separator + 1) !== path) continue
    const match = /^(\d{6}) ([a-f0-9]{40}|[a-f0-9]{64}) ([123])$/.exec(row.slice(0, separator))
    if (match) entries.set(match[3]!, { mode: match[1]!, id: match[2]! })
  }
  if (!entries.size) return null
  const version = async (stage: string): Promise<ConflictVersion> => {
    const entry = entries.get(stage)
    if (!entry) return 'absent'
    // Symlinks and submodules are not regular text files.
    if (entry.mode !== '100644' && entry.mode !== '100755') return 'unavailable'
    const size = await gitIn(repo, ['cat-file', '-s', entry.id], 10_000)
    if (!size.ok || !/^\d+$/.test(size.out.trim()) || Number(size.out.trim()) > CONFLICT_TEXT_MAX) return 'unavailable'
    const blob = await gitIn(repo, ['cat-file', 'blob', entry.id], 10_000)
    return blob.ok && !/[\0\uFFFD]/.test(blob.out) ? { text: blob.out } : 'unavailable'
  }
  const [base, current, incoming] = await Promise.all([version('1'), version('2'), version('3')])
  return { base, current, incoming }
}

const IMAGE_MAX = 4 * 1024 * 1024
const imagePath = (p: unknown): p is string => typeof p === 'string' && insidePath(p) && /\.(?:png|jpe?g)$/i.test(p)

function imageData(data: string): string {
  if (data.startsWith('iVBORw0KGgo')) return 'data:image/png;base64,' + data
  if (data.startsWith('/9j/')) return 'data:image/jpeg;base64,' + data
  return 'unavailable'
}

// The sides of a change below are the file's bytes in base64, null where it does not exist, or
// 'unavailable' (which no base64 text can be).

/** Read a regular blob by its immutable ID after checking its size. */
async function revisionSide(repo: Repo, ref: string, path: string, max: number): Promise<string | null> {
  const entry = await gitIn(repo, ['--literal-pathspecs', 'ls-tree', '-l', '-z', ref, '--', path])
  if (!entry.ok) return 'unavailable'
  if (!entry.out) return null
  const blob = /^100(?:644|755) blob ([0-9a-f]{40,64}) +(\d+)\t/.exec(entry.out)
  return blob ? blobSide(repo, blob[1]!, Number(blob[2]), max) : 'unavailable'
}

async function indexSide(repo: Repo, path: string, max: number): Promise<string | null> {
  const entry = await gitIn(repo, ['ls-files', '--stage', '-z', '--', pathspec(path)])
  if (!entry.ok) return 'unavailable'
  if (!entry.out) return null
  const blob = /^100(?:644|755) ([0-9a-f]{40,64}) 0\t/.exec(entry.out)
  if (!blob) return 'unavailable'
  const size = await gitIn(repo, ['cat-file', '-s', blob[1]!])
  return size.ok && /^\d+$/.test(size.out.trim()) ? blobSide(repo, blob[1]!, Number(size.out), max) : 'unavailable'
}

async function blobSide(repo: Repo, id: string, size: number, max: number): Promise<string> {
  if (size > max) return 'unavailable'
  const data = await git(tmpdir(), ['--git-dir=' + repo.gitDir, 'cat-file', 'blob', id], 10_000, undefined,
    { about: repo.top, optional: true, base64Limit: max * 2, localObjectsOnly: true })
  return data.ok ? data.out : 'unavailable'
}

async function workingSide(repo: Repo, folder: string, path: string, max: number): Promise<string | null> {
  // Only files git tracks or would list as new. Never read an ignored or linked file.
  const listed = await gitIn(repo, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', pathspec(path)])
  if (!listed.ok || !listed.out.split('\0').includes(path)) return null
  const file = join(repo.top, path)
  try {
    await realInside(folder, dirname(file))
    const info = await lstat(file)
    if (!info.isFile() || info.size > max) return 'unavailable'
    const [root, real] = await realInside(folder, file)
    if (!insidePath(toSlash(relative(root, real)))) return 'unavailable'
    const data = await readBoundedFile(real, max)
    return data === null ? 'unavailable' : data.toString('base64')
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'unavailable'
  }
}

/** Whether HEAD names a branch with no commit on it yet: nothing was there before, which is not a failed read. */
async function unborn(repo: Repo): Promise<boolean> {
  const head = await gitIn(repo, ['symbolic-ref', '--quiet', 'HEAD'])
  if (!head.ok) return false
  const found = await gitIn(repo, ['for-each-ref', '--format=%(refname)', head.out.trim()])
  return found.ok && !found.out.trim() && !found.err.trim()
}

/** Both sides of one file's change, and where each is from the session's folder. */
export async function changeSides(folder: unknown, group: unknown, path: unknown, oldPath: unknown, scope: unknown, comparison: unknown,
  wanted: (path: unknown) => path is string, max: number): Promise<{ folder: string; oldName: string; name: string; before: string | null; after: string | null } | null> {
  if (!folderOk(folder) || !wanted(path) || (oldPath !== undefined && !wanted(oldPath))) return null
  if (group !== 'committed' && group !== 'uncommitted') return null
  const repo = await repoOf(folder)
  const fromPath = typeof oldPath === 'string' ? oldPath : path
  if (!repo || ![fromPath, path].every((p) => insidePath(toSlash(relative(folder, join(repo.top, p)))))) return null
  const range = group === 'committed' ? await committedRange(repo, comparison) : null
  if (group === 'committed' && !range) return null
  const staged = group === 'uncommitted' && scope === 'staged'
  const unstaged = group === 'uncommitted' && scope === 'unstaged'
  const from = range ? range.before : !unstaged && await unborn(repo) ? null : 'HEAD'
  const [before, after] = await Promise.all([
    unstaged ? indexSide(repo, fromPath, max) : from === null ? null : revisionSide(repo, from, fromPath, max),
    range ? revisionSide(repo, range.after, path, max)
      : staged ? indexSide(repo, path, max)
      : workingSide(repo, folder, path, max),
  ])
  const named = (p: string) => toSlash(relative(folder, join(repo.top, p)))
  return { folder, oldName: named(fromPath), name: named(path), before, after }
}

export async function changeImages(folder: unknown, group: unknown, path: unknown, oldPath: unknown, scope?: unknown, comparison?: unknown): Promise<ImageChange | null> {
  const sides = await changeSides(folder, group, path, oldPath, scope, comparison, imagePath, IMAGE_MAX)
  const shown = (data: string | null) => (data === null || data === 'unavailable' ? data : imageData(data))
  return sides && (sides.before !== null || sides.after !== null) ? { before: shown(sides.before), after: shown(sides.after) } : null
}
