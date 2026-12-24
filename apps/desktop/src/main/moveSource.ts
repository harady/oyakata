// What a conversation leaves with when it goes on on another machine: the commits of its folder that
// are not there yet, and the changes not committed. It is read, never changed: the changes are taken
// down through an index and an object store of their own, in a temporary folder, so the repository
// here has no commit, branch, stash or staged file more or less for it.
//
// It goes as a git bundle, which the git there fetches from as from any repository (see
// moveTarget.ts): it takes nothing whose commits before it are missing there.

import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, isAbsolute, join, normalize, relative, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { WORKTREES_DIR } from '@oyakata/core'
import type { MoveProblem } from '../shared/api'
import { onItsDrive } from './drivePath'
import { repositoryTrusted } from './folderTrust'
import { git, type GitRun } from './worktrees'

/** Left there half done by git: what is checked out is not what the branch will be. */
const UNDER_WAY = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer', 'BISECT_LOG']
/** As many of the last commits are told to the other machine, to find one that both have. */
const RECENT_MAX = 2000
/** The names of commits and files shown; the count is told all the same. */
const NAMES_MAX = 200

export const moveRef = (id: string, what: 'head' | 'changes' | 'staged'): string => `refs/oyakata/move/${id}/${what}`

export interface MoveSource {
  top: string
  /** The session's folder, from the top of the checkout on. */
  inside: string
  commit: string
  branch: string | null
  /** The commits the repository began with. */
  first: string[]
  /** Its last commits, newest first. */
  recent: string[]
  /** Files with changes not committed, new ones among them. */
  changed: string[]
  /** The names some of them had before. */
  renamed: string[]
  /** Those git no longer keeps here, whether or not something is still there under the name: they go as deleted. */
  gone: string[]
  /** Those that are gone here, or that git no longer keeps. */
  deleted: string[]
  changedBytes: number
  /** Files and folders that stay here: git ignores them, or they are repositories of their own. */
  stays: string[]
  /** All of that in one word: another one, and something changed since. */
  state: string
}

export type SourceLook = { ok: true; source: MoveSource } | { ok: false; problem: MoveProblem }

async function read(cwd: string, args: string[], input?: string, run?: GitRun, timeout = 60_000): Promise<string> {
  const result = await git(cwd, args, timeout, input, run)
  if (!result.ok) throw new Error(result.err.trim() || `git ${args[0]} failed.`)
  return result.out
}

const lines = (out: string): string[] => out.split(/\r?\n/).filter(Boolean)

/** The files of `git status --porcelain=v2 -z`, by what is to be done with them. */
export function statusFiles(out: string): { changed: string[]; renamed: string[]; gone: string[]; nested: string[]; ignored: string[]; unmerged: boolean; submodule: boolean } {
  const found = { changed: [] as string[], renamed: [] as string[], gone: [] as string[], nested: [] as string[], ignored: [] as string[], unmerged: false, submodule: false }
  const parts = out.split('\0')
  const fresh = new Set<string>()
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i]!
    const kind = line[0]
    if (kind === '1' || kind === '2') {
      const fields = line.split(' ')
      if (fields[2]!.startsWith('S') && fields[2] !== 'S...') found.submodule = true
      // One added, moved to another commit or taken out: its commit may be nowhere but here.
      if (fields[3] === '160000' || fields[4] === '160000' || fields[5] === '160000') found.submodule = true
      const name = fields.slice(kind === '1' ? 8 : 9).join(' ')
      found.changed.push(name)
      if (fields[1]!.startsWith('D')) found.gone.push(name)
      if (kind === '2') {
        const before = parts[++i]!
        found.renamed.push(before)
        found.gone.push(before)
      }
    } else if (kind === 'u') found.unmerged = true
    // Every new file is named by itself, so what is left as a folder is a repository of its own.
    else if (kind === '?') {
      if (line.endsWith('/')) found.nested.push(line.slice(2))
      else fresh.add(line.slice(2))
    }
    else if (kind === '!') found.ignored.push(line.slice(2))
  }
  // Taken out of git and still on the disk, a file is named as a new one too; when it is not, git
  // ignores it now (a `.env` committed by mistake, say), and what is in it stays here.
  found.gone = found.gone.filter((name) => !fresh.has(name))
  found.changed = [...new Set([...found.changed, ...fresh])]
  return found
}

/** Of these files, whether one is kept with Git LFS: the repository holds only a note of it, and the file is sent another way. */
async function anyLfs(top: string, files: readonly string[]): Promise<boolean> {
  if (!files.length) return false
  const said = (await read(top, ['check-attr', '-z', '--stdin', 'filter'], `${files.join('\0')}\0`)).split('\0')
  return said.some((word, i) => i % 3 === 2 && word === 'lfs')
}

/** Looks at the folder of a conversation about to go. Throws when git cannot read it. */
export async function lookAtSource(cwd: string): Promise<SourceLook> {
  const found = await git(cwd, ['rev-parse', '--show-toplevel'], 10_000)
  if (!found.ok) return { ok: false, problem: 'no-repository' }
  // Its files are read as git keeps them, which its own filters may have a say in.
  if (!(await repositoryTrusted(cwd))) return { ok: false, problem: 'not-trusted' }
  const top = await onItsDrive(cwd, normalize(found.out.trim()))
  const [status, gitDir] = await Promise.all([
    read(top, ['status', '--porcelain=v2', '-z', '--untracked-files=all', '--ignored=matching', '--ignore-submodules=none']),
    read(top, ['rev-parse', '--absolute-git-dir']),
  ])
  const head = await git(top, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], 10_000)
  if (!head.ok) return { ok: false, problem: 'no-commits' }
  const commit = head.out.trim()
  const { changed, renamed, gone, nested, ignored, unmerged, submodule } = statusFiles(status)
  if (unmerged || UNDER_WAY.some((name) => existsSync(join(normalize(gitDir.trim()), name)))) return { ok: false, problem: 'under-way' }
  if (submodule) return { ok: false, problem: 'submodule' }
  if (await anyLfs(top, changed)) return { ok: false, problem: 'lfs' }
  const [branch, first, recent] = await Promise.all([
    git(top, ['symbolic-ref', '--quiet', '--short', 'HEAD'], 10_000),
    read(top, ['rev-list', '--max-parents=0', 'HEAD']),
    read(top, ['rev-list', `--max-count=${RECENT_MAX}`, 'HEAD']),
  ])
  const out = new Set(gone)
  const deleted: string[] = []
  let changedBytes = 0
  const looks: string[] = []
  for (const file of changed) {
    // One deleted has none.
    const info = await lstat(join(top, file)).catch(() => null)
    if (info?.isFile() && !out.has(file)) changedBytes += info.size
    if (!info || out.has(file)) deleted.push(file)
    looks.push(`${file}\0${info ? `${info.size} ${info.mtimeMs}` : 'gone'}`)
  }
  // The worktrees made here are in it; what else is there stays here as well.
  const moreThanWorktrees = (await readdir(join(top, '.claude')).catch(() => [])).some((name) => name !== 'worktrees')
  const on = branch.ok ? branch.out.trim() : null
  const inside = relative(top, resolve(cwd))
  return {
    ok: true,
    source: {
      top,
      inside: inside.startsWith('..') || isAbsolute(inside) ? '' : inside.replaceAll('\\', '/'),
      commit,
      branch: on,
      first: lines(first),
      recent: lines(recent),
      changed,
      renamed,
      gone,
      deleted,
      changedBytes,
      stays: [...nested, ...ignored.filter((path) => !path.startsWith(`${WORKTREES_DIR}/`) && (path !== '.claude/' || moreThanWorktrees))],
      state: createHash('sha256').update(JSON.stringify([commit, on, status.split('\0').filter((line) => !line.startsWith('! ')), looks])).digest('hex'),
    },
  }
}

/** Of these commits of another machine, those that are here too. */
export async function commitsHere(top: string, commits: readonly string[]): Promise<string[]> {
  if (!commits.length) return []
  const said = lines(await read(top, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], `${commits.join('\n')}\n`, { localObjectsOnly: true }))
  return said.flatMap((line) => (line.endsWith(' commit') ? [line.slice(0, -7)] : []))
}

/** Whether everything of `commit` is in what is checked out here. */
export async function holdsCommit(source: Pick<MoveSource, 'top' | 'commit'>, commit: string): Promise<boolean> {
  return (await git(source.top, ['merge-base', '--is-ancestor', '--end-of-options', commit, source.commit], 30_000)).ok
}

/** The commits that are not there yet, given those of there that are here too (`known`), newest first; `which` changes when any other would go; and whether a file of theirs is kept with Git LFS. */
export async function commitsToSend(source: Pick<MoveSource, 'top' | 'commit'>, known: readonly string[]): Promise<{ count: number; subjects: string[]; which: string; lfs: boolean }> {
  const not = known.map((commit) => `^${commit}`)
  const asked = `${[source.commit, ...not].join('\n')}\n`
  const [listed, subjects, files] = await Promise.all([
    read(source.top, ['rev-list', '--stdin'], asked),
    read(source.top, ['log', '--stdin', '--format=%s', `--max-count=${NAMES_MAX}`], asked),
    read(source.top, ['log', '--stdin', '--format=', '--name-only', '-z', '--no-renames', '-m'], asked),
  ])
  const commits = lines(listed).sort()
  return { count: commits.length, subjects: subjects.split(/\r?\n/).slice(0, -1), which: createHash('sha256').update(commits.join('\n')).digest('hex'), lfs: await anyLfs(source.top, [...new Set(files.split('\0').map((f) => f.replace(/^\n+/, '')).filter(Boolean))]) }
}

/** Git reads a list of folders there, so one with the list's own separator in its name is quoted. */
const asAlternate = (path: string): string => (path.includes(delimiter) || path.startsWith('"') ? JSON.stringify(path) : path)

/** How git runs with an index and an object store of its own in `folder`, over those of the repository, which it only reads. */
async function apartIn(top: string, folder: string): Promise<GitRun & { index: string }> {
  const [index, objects] = await Promise.all([
    read(top, ['rev-parse', '--path-format=absolute', '--git-path', 'index']),
    read(top, ['rev-parse', '--path-format=absolute', '--git-path', 'objects']),
  ])
  const own = join(folder, 'objects')
  await mkdir(own, { recursive: true })
  const before = process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES
  return {
    index: normalize(index.trim()),
    env: {
      GIT_INDEX_FILE: join(folder, 'index'),
      GIT_OBJECT_DIRECTORY: own,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: [asAlternate(normalize(objects.trim())), ...(before ? [before] : [])].join(delimiter),
      GIT_AUTHOR_NAME: 'Oyakata', GIT_AUTHOR_EMAIL: 'oyakata@localhost', GIT_COMMITTER_NAME: 'Oyakata', GIT_COMMITTER_EMAIL: 'oyakata@localhost',
    },
  }
}

/** The files of `source` as they are now, changes not committed among them, as a tree of git's; null when nothing is changed. */
async function changedTree(source: MoveSource, folder: string, { index, ...apart }: GitRun & { index: string }): Promise<string | null> {
  if (!source.changed.length) return null
  await copyFile(index, join(folder, 'index'))
  // By name, so that nothing goes that was not shown. Line endings are made git's, as a commit makes them.
  const gone = new Set(source.gone)
  const update = async (how: string[], names: string[]): Promise<void> => {
    if (names.length) await read(source.top, ['-c', 'core.safecrlf=false', 'update-index', ...how, '-z', '--stdin'], `${names.join('\0')}\0`, apart, 120_000)
  }
  await update(['--force-remove'], source.gone)
  await update(['--add', '--remove', '--replace'], [...source.renamed, ...source.changed].filter((name) => !gone.has(name)))
  return (await read(source.top, ['write-tree'], undefined, apart)).trim()
}

/** What changedTree says, for a look later at whether the files are still as they were. `folder`: empty, and the app's own. */
export async function treeNow(source: MoveSource, folder: string): Promise<string | null> {
  return changedTree(source, folder, await apartIn(source.top, folder))
}

/**
 * Writes what is to go in one file in `folder` (empty, and the app's own): the commits that are not
 * there, and the changes not committed as one more commit after them (`changes`), which is taken apart
 * again there. `file` is null when it has everything already; `tree`: see treeNow. `withStaged`: what
 * is staged goes too, as a commit of its own (`staged`, of the files `stagedTree`).
 */
export async function packSource(source: MoveSource, known: readonly string[], id: string, folder: string, withStaged = false): Promise<{ file: string | null; changes: string | null; tree: string | null; staged: string | null; stagedTree: string | null }> {
  const { top, commit } = source
  const [{ index, ...apart }, format] = await Promise.all([apartIn(top, folder), read(top, ['rev-parse', '--show-object-format'])])
  const asCommit = async (tree: string): Promise<string> => (await read(top, ['commit-tree', '--no-gpg-sign', tree, '-p', commit, '-m', 'Changes not committed'], undefined, apart)).trim()
  let stagedTree: string | null = null
  if (withStaged && source.changed.length) {
    await copyFile(index, join(folder, 'index'))
    stagedTree = (await read(top, ['write-tree'], undefined, apart)).trim()
  }
  const staged = stagedTree && (await asCommit(stagedTree))
  const tree = await changedTree(source, folder, { index, ...apart })
  const changes = tree && (await asCommit(tree))
  if (!changes && known.includes(commit)) return { file: null, changes, tree, staged, stagedTree }
  const wanted = `${[commit, ...(changes ? [changes] : []), ...(staged ? [staged] : []), ...known.map((one) => `^${one}`)].join('\n')}\n`
  // What must be there already, as git's own bundles say it.
  const needed = lines(await read(top, ['rev-list', '--boundary', '--stdin'], wanted, apart)).filter((line) => line.startsWith('-'))
  await read(top, ['pack-objects', '--revs', '--delta-base-offset', '--quiet', join(folder, 'pack')], wanted, apart, 300_000)
  const pack = (await readdir(folder)).find((name) => /^pack-[a-f0-9]+\.pack$/.test(name))
  if (!pack) throw new Error('git pack-objects wrote nothing.')
  const file = join(folder, 'move.bundle')
  const kind = format.trim()
  const out = createWriteStream(file)
  out.write([
    ...(kind === 'sha1' ? ['# v2 git bundle'] : ['# v3 git bundle', `@object-format=${kind}`]),
    ...needed,
    `${commit} ${moveRef(id, 'head')}`,
    ...(changes ? [`${changes} ${moveRef(id, 'changes')}`] : []),
    ...(staged ? [`${staged} ${moveRef(id, 'staged')}`] : []),
    '', '',
  ].join('\n'))
  await pipeline(createReadStream(join(folder, pack)), out)
  return { file, changes, tree, staged, stagedTree }
}

/** What a checkout holds: the commit it is on, and its files and what is staged as trees of git's. */
export interface Contents {
  commit: string
  files: string
  staged: string
}

/** The files of a commit, as a tree of git's. */
export const treeOf = async (top: string, commit: string): Promise<string> => (await read(top, ['rev-parse', '--verify', '--end-of-options', `${commit}^{tree}`])).trim()

/**
 * What the checkout at `top` holds, read without changing it. Of its files, those of `source` are
 * looked at: another may read as changed right after git wrote it, where the repository keeps line
 * endings that its own rules would not.
 */
export async function contentsOf(top: string, source: MoveSource | null): Promise<Contents> {
  const folder = await mkdtemp(join(tmpdir(), 'oyakata-look-'))
  try {
    const { index, ...apart } = await apartIn(top, folder)
    await copyFile(index, join(folder, 'index'))
    const [head, staged] = await Promise.all([read(top, ['rev-parse', '--verify', 'HEAD^{commit}']), read(top, ['write-tree'], undefined, apart)])
    const files = source && (await changedTree({ ...source, top }, folder, { index, ...apart }))
    return { commit: head.trim(), files: files ?? staged.trim(), staged: staged.trim() }
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {})
  }
}

/** Whether nothing in the checkout at `top` is changed but the files of `source`. */
export async function changedOnly(top: string, source: MoveSource | null): Promise<boolean> {
  const { changed, renamed, nested, unmerged } = statusFiles(await read(top, ['--no-optional-locks', 'status', '--porcelain=v2', '-z', '--untracked-files=all', '--ignore-submodules=none']))
  const known = new Set([...(source?.changed ?? []), ...(source?.renamed ?? [])])
  return !unmerged && !nested.length && [...changed, ...renamed].every((name) => known.has(name))
}
