// What a conversation leaves with when it goes on on another machine: the commits of its folder that
// are not there yet, and the changes not committed. It is read, never changed: the changes are taken
// down through an index and an object store of their own, in a temporary folder, so the repository
// here has no commit, branch, stash or staged file more or less for it.
//
// It goes as a git bundle, which the git there fetches from as from any repository (see
// moveTarget.ts): it takes nothing whose commits before it are missing there.

import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { copyFile, lstat, mkdir, readdir } from 'node:fs/promises'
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

export const moveRef = (id: string, what: 'head' | 'changes'): string => `refs/oyakata/move/${id}/${what}`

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
export function statusFiles(out: string): { changed: string[]; renamed: string[]; nested: string[]; ignored: string[]; unmerged: boolean; submodule: boolean } {
  const found = { changed: [] as string[], renamed: [] as string[], nested: [] as string[], ignored: [] as string[], unmerged: false, submodule: false }
  const parts = out.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i]!
    const kind = line[0]
    if (kind === '1' || kind === '2') {
      const fields = line.split(' ')
      if (fields[2]!.startsWith('S') && fields[2] !== 'S...') found.submodule = true
      // One added, moved to another commit or taken out: its commit may be nowhere but here.
      if (fields[3] === '160000' || fields[4] === '160000' || fields[5] === '160000') found.submodule = true
      found.changed.push(fields.slice(kind === '1' ? 8 : 9).join(' '))
      if (kind === '2') found.renamed.push(parts[++i]!)
    } else if (kind === 'u') found.unmerged = true
    // Every new file is named by itself, so what is left as a folder is a repository of its own.
    else if (kind === '?') (line.endsWith('/') ? found.nested : found.changed).push(line.slice(2))
    else if (kind === '!') found.ignored.push(line.slice(2))
  }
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
  const { changed, renamed, nested, ignored, unmerged, submodule } = statusFiles(status)
  if (unmerged || UNDER_WAY.some((name) => existsSync(join(normalize(gitDir.trim()), name)))) return { ok: false, problem: 'under-way' }
  if (submodule) return { ok: false, problem: 'submodule' }
  if (await anyLfs(top, changed)) return { ok: false, problem: 'lfs' }
  const [branch, first, recent] = await Promise.all([
    git(top, ['symbolic-ref', '--quiet', '--short', 'HEAD'], 10_000),
    read(top, ['rev-list', '--max-parents=0', 'HEAD']),
    read(top, ['rev-list', `--max-count=${RECENT_MAX}`, 'HEAD']),
  ])
  let changedBytes = 0
  const looks: string[] = []
  for (const file of changed) {
    // One deleted has none.
    const info = await lstat(join(top, file)).catch(() => null)
    if (info?.isFile()) changedBytes += info.size
    looks.push(`${file}\0${info ? `${info.size} ${info.mtimeMs}` : 'gone'}`)
  }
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
      changedBytes,
      stays: [...nested, ...ignored.filter((path) => !path.startsWith(`${WORKTREES_DIR}/`) && path !== '.claude/')],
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
export async function holdsCommit(source: MoveSource, commit: string): Promise<boolean> {
  return (await git(source.top, ['merge-base', '--is-ancestor', '--end-of-options', commit, source.commit], 30_000)).ok
}

/** The commits that are not there yet, given those of there that are here too (`known`), newest first; and whether a file of theirs is kept with Git LFS. */
export async function commitsToSend(source: MoveSource, known: readonly string[]): Promise<{ count: number; subjects: string[]; lfs: boolean }> {
  const not = known.map((commit) => `^${commit}`)
  const asked = `${[source.commit, ...not].join('\n')}\n`
  const [count, subjects, files] = await Promise.all([
    read(source.top, ['rev-list', '--count', '--stdin'], asked),
    read(source.top, ['log', '--stdin', '--format=%s', `--max-count=${NAMES_MAX}`], asked),
    read(source.top, ['log', '--stdin', '--format=', '--name-only', '-z', '--no-renames', '-m'], asked),
  ])
  return { count: Number(count.trim()), subjects: subjects.split(/\r?\n/).slice(0, -1), lfs: await anyLfs(source.top, [...new Set(files.split('\0').map((f) => f.replace(/^\n+/, '')).filter(Boolean))]) }
}

/** Git reads a list of folders there, so one with the list's own separator in its name is quoted. */
const asAlternate = (path: string): string => (path.includes(delimiter) || path.startsWith('"') ? JSON.stringify(path) : path)

/**
 * Writes what is to go in one file in `folder` (empty, and the app's own): the commits that are not
 * there, and the changes not committed as one more commit after them (`changes`), which is taken apart
 * again there. `file` is null when it has everything already.
 */
export async function packSource(source: MoveSource, known: readonly string[], id: string, folder: string): Promise<{ file: string | null; changes: string | null }> {
  const { top, commit } = source
  const [index, objects, format] = await Promise.all([
    read(top, ['rev-parse', '--path-format=absolute', '--git-path', 'index']),
    read(top, ['rev-parse', '--path-format=absolute', '--git-path', 'objects']),
    read(top, ['rev-parse', '--show-object-format']),
  ])
  const own = join(folder, 'objects')
  await mkdir(own, { recursive: true })
  const before = process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES
  const apart: GitRun = {
    env: {
      GIT_INDEX_FILE: join(folder, 'index'),
      GIT_OBJECT_DIRECTORY: own,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: [asAlternate(normalize(objects.trim())), ...(before ? [before] : [])].join(delimiter),
      GIT_AUTHOR_NAME: 'Oyakata', GIT_AUTHOR_EMAIL: 'oyakata@localhost', GIT_COMMITTER_NAME: 'Oyakata', GIT_COMMITTER_EMAIL: 'oyakata@localhost',
    },
  }
  let changes: string | null = null
  if (source.changed.length) {
    await copyFile(normalize(index.trim()), join(folder, 'index'))
    // By name, so that nothing goes that was not shown. Line endings are made git's, as a commit makes them.
    await read(top, ['-c', 'core.safecrlf=false', 'update-index', '--add', '--remove', '--replace', '-z', '--stdin'], `${[...source.renamed, ...source.changed].join('\0')}\0`, apart, 120_000)
    const tree = (await read(top, ['write-tree'], undefined, apart)).trim()
    changes = (await read(top, ['commit-tree', '--no-gpg-sign', tree, '-p', commit, '-m', 'Changes not committed'], undefined, apart)).trim()
  }
  if (!changes && known.includes(commit)) return { file: null, changes }
  const wanted = `${[commit, ...(changes ? [changes] : []), ...known.map((one) => `^${one}`)].join('\n')}\n`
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
    '', '',
  ].join('\n'))
  await pipeline(createReadStream(join(folder, pack)), out)
  return { file, changes }
}
