// The files of a session's folder, and the words in them: what is typed in "Find text in project files"
// is looked for by git, which reads a large repository in about a second, and elsewhere file by file.
// Only read; nothing here is ever written.

import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { Worker } from 'node:worker_threads'
import { insidePath, isNetworkPath } from '@oyakata/core'
import { folderOk } from './changes'
import { checkLinks, diskOnce, LeadsElsewhere, onItsDrive, type Disk } from './drivePath'
import { readBoundedFile } from './readBoundedFile'
import { git, GIT_LEFT_OUT } from './worktrees'
import type { FileContentMatch, FileContentSearch, WordsLook } from '../shared/api'

/** A walk of a folder without git (done in the main process) lists at most this many files. */
const FILE_LIMIT = 20000
/** What git lists is cut at this many, far above a very large repository (100,000 files); matching them takes about 60 ms. */
const GIT_FILE_LIMIT = 200_000
const SKIP = new Set(['.git', 'node_modules', 'dist', 'out', 'build', '.next', '.cache', '__pycache__', '.venv'])

/** Files under a folder without git: a walk that leaves out build output and dependencies. */
function walk(root: string): string[] {
  const out: string[] = []
  const stack = [root]
  while (stack.length && out.length < FILE_LIMIT) {
    const dir = stack.pop()!
    let list: import('node:fs').Dirent[]
    try {
      list = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const d of list) {
      if (d.isDirectory()) {
        if (!SKIP.has(d.name) && !d.name.startsWith('.')) stack.push(join(dir, d.name))
      } else if (d.isFile()) {
        out.push(relative(root, join(dir, d.name)).split(sep).join('/'))
        if (out.length >= FILE_LIMIT) break
      }
    }
  }
  return out
}

/**
 * The files of a folder, relative to it, with `/` between parts: in a git
 * repository the tracked and new files that are not ignored (as git sees
 * them), elsewhere a walk of the folder.
 */
export async function folderFiles(cwd: string): Promise<string[]> {
  // Through the app's one way of running git (see worktrees.ts): no command the repository's
  // configuration names runs, and nothing is read while the folder is being taken away.
  const listed = await git(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], 15_000, undefined, { optional: true })
  if (listed.ok) return listed.out.split('\0').filter(Boolean).slice(0, GIT_FILE_LIMIT)
  return listed.err === GIT_LEFT_OUT ? [] : walk(cwd)
}

export interface WordsLookedFor extends WordsLook {
  /** So many files are enough: git is stopped once it has found them. */
  enough?: number
  /** Ends the search, git with it: what it has found by then is not said. */
  until?: AbortSignal
}

/**
 * What git grep is asked with. Upper and lower case of other letters than A to Z are written out, as
 * git tells them apart or not by the language the app was started in.
 */
export function grepWords(words: string, look: WordsLookedFor = {}): string[] {
  const word = look.wholeWord ? ['-w'] : []
  // A line may end as Windows has it: `$` is before that too.
  if (look.regex) return [...word, ...(look.matchCase ? [] : ['-i']), '-P', '-e', `(*ANYCRLF)${words}`]
  if (look.matchCase) return [...word, '-F', '-e', words]
  const cases = (c: string) => [...new Set([c, c.toLowerCase(), c.toUpperCase()])].filter((x) => [...x].length === 1)
  const letters = [...words].map((c) => (/[^\x00-\x7f]/.test(c) ? cases(c) : [c]))
  if (letters.every((l) => l.length === 1)) return [...word, '-i', '-F', '-e', words]
  return [...word, '-i', '-E', '-e', letters.map((l) => (l.length > 1 ? `(${l.join('|')})` : l[0]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('')]
}

/** More folders than this left out are not named to git: the files are read one by one instead. */
const LEFT_OUT_MOST = 50

/**
 * The folders of a repository that a link has taken the place of and that lead to another computer:
 * git would read through them, and only looking there connects to it (see checkLinks).
 */
export async function foldersElsewhere(root: string, disk: Disk, until?: AbortSignal): Promise<string[] | null> {
  if (process.platform !== 'win32') return []
  const listed = await git(root, ['ls-files', '-z', '--cached'], 15_000, undefined, { optional: true })
  if (!listed.ok) return null
  const folders = new Set<string>()
  for (const file of listed.out.split('\0')) if (file.includes('/')) folders.add(file.slice(0, file.lastIndexOf('/')))
  const away: string[] = []
  const left = [...folders]
  // A few at a time: thousands at once keep the app from answering meanwhile, and are no sooner done.
  await Promise.all(Array.from({ length: 16 }, async () => {
    for (let folder = left.pop(); folder !== undefined && !until?.aborted; folder = left.pop()) {
      await checkLinks(join(root, folder), { given: root, real: root }, disk).catch((err: unknown) => err instanceof LeadsElsewhere && away.push(folder!))
    }
  }))
  return away
}

/**
 * What git grep finds of the words in a folder (its real path), as `answer` asks for it (`-l`: the
 * names alone), each name ended by a zero. Null where git cannot say: a folder without git, or too slow.
 * `more`: it was stopped with enough. Who asks checks where a file leads before reading it.
 */
export async function grepFolder(root: string, answer: readonly string[], words: string, look: WordsLookedFor = {}, disk: Disk = diskOnce()): Promise<{ out: string; more?: true } | null> {
  const { until } = look
  const away = await foldersElsewhere(root, disk, until)
  if (until?.aborted || !away || away.length > LEFT_OUT_MOST) return null
  let stop = () => {}
  let named = 0
  const enough = look.enough ?? Infinity
  const ends = () => stop()
  const stoppable = (look.enough || until) && {
    started: (stopGit: () => void) => {
      stop = stopGit
      if (until?.aborted) stop()
      else until?.addEventListener('abort', ends)
    },
    output: (text: string) => {
      named += text.split('\0').length - 1
      if (named >= enough) stop()
    },
  }
  // Said outright, so that the person's own configuration of grep does not change what it answers.
  const found = await git(root, ['grep', ...answer, '-z', '-I', '--untracked', '--no-recurse-submodules', '--no-textconv', '--no-full-name', '--no-color',
    ...grepWords(words, look), '--', '.', ...away.map((folder) => `:(exclude,literal)${folder}`)], 30_000, undefined, { optional: true, ...stoppable })
  until?.removeEventListener('abort', ends)
  if (until?.aborted) return null
  if (found.stopped && named >= enough) return { out: found.out, more: true }
  // Git ends with 1 when nothing has them.
  return found.ok || found.code === 1 ? { out: found.out } : null
}

/**
 * The files of a folder (its real path) that may have the words, relative to it: in a git repository
 * those git finds them in, elsewhere every file (`looked` says which). `more`: git was stopped with
 * enough of them.
 */
export async function filesWithText(root: string, words: string, look: WordsLookedFor = {}, disk: Disk = diskOnce()): Promise<{ files: string[]; looked: boolean; more?: true }> {
  const found = await grepFolder(root, ['-l'], words, look, disk)
  if (look.until?.aborted) return { files: [], looked: true }
  if (!found) return { files: [...new Set(await folderFiles(root))], looked: false }
  // Each name ends with a zero: one cut short by the stop is left out.
  return { files: [...new Set(found.out.split('\0').slice(0, -1))], looked: true, ...(found.more ? { more: true } : {}) }
}

/** Lines shown at most. */
const MATCHES_MOST = 100
/** A line is shown, and its match kept, up to so many letters. */
const SHOWN_AFTER = 120

/** What the lines are matched with, or null for a regular expression that cannot be read. */
export function linePattern(words: string, look: WordsLook): RegExp | null {
  const source = look.regex ? words : words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // Outside the strict reading of `u`, a sign too many with a backslash (`\-`) is taken as it is.
  for (const flags of ['gu', 'g']) {
    try {
      new RegExp(source, flags)
      return new RegExp(look.wholeWord ? `(?<!\\w)(?:${source})(?!\\w)` : source, look.matchCase ? flags : `${flags}i`)
    } catch {
      // Read the other way, or not at all.
    }
  }
  return null
}

interface LineHit { line: number; column: number; text: string; excerpt: string }

/** The lines of a text that match, found apart from the app's own thread: a regular expression can take for ever. */
const MATCHER = `
const { parentPort, workerData } = require('node:worker_threads')
const { pattern, after } = workerData
parentPort.on('message', ({ text, most }) => {
  const hits = []
  const lines = text.split(/\\r\\n|\\n|\\r/)
  for (let i = 0; i < lines.length && hits.length < most; i++) {
    for (const hit of lines[i].matchAll(pattern)) {
      if (!hit[0]) continue
      const start = Math.max(0, hit.index - 45), end = hit.index + after
      hits.push({ line: i + 1, column: hit.index + 1, text: hit[0].slice(0, after), excerpt: (start ? '…' : '') + lines[i].slice(start, end) + (lines[i].length > end ? '…' : '') })
      break
    }
  }
  parentPort.postMessage(hits)
})`
/** One file taking longer than this ends the search, */
const FILE_MS = 3000
/** and so do all of them together. */
const FILES_MS = 10_000

function lineMatcher(pattern: RegExp): { lines: (text: string, most: number) => Promise<LineHit[] | null>; end: () => void } {
  const worker = new Worker(MATCHER, { eval: true, workerData: { pattern, after: SHOWN_AFTER } })
  let answer: (hits: LineHit[] | null) => void = () => {}
  worker.on('message', (hits: LineHit[]) => answer(hits))
  worker.on('error', () => answer(null))
  let left = FILES_MS
  return {
    lines: (text, most) => new Promise((done) => {
      const from = Date.now()
      const late = setTimeout(() => answer(null), Math.max(0, Math.min(FILE_MS, left)))
      answer = (hits) => {
        clearTimeout(late)
        left -= Date.now() - from
        done(hits)
      }
      worker.postMessage({ text, most })
    }),
    end: () => void worker.terminate(),
  }
}

/** Find words in ordinary files of one session's folder. Keep the work and the reply bounded. */
export async function findFileContents(folder: unknown, query: unknown, how?: unknown, until?: AbortSignal): Promise<FileContentSearch> {
  const matches: FileContentMatch[] = []
  if (!folderOk(folder) || typeof query !== 'string' || !query.trim() || query.length > 200 || /[\0\r\n]/.test(query)) {
    return { matches, partial: false }
  }
  const asked = (how && typeof how === 'object' ? how : {}) as WordsLook
  const look: WordsLook = { matchCase: asked.matchCase === true, wholeWord: asked.wholeWord === true, regex: asked.regex === true }
  const pattern = linePattern(query, look)
  if (!pattern) return { matches, partial: false, badPattern: true }
  const root = await realpath(folder)
  if (isNetworkPath(await onItsDrive(folder, root))) return { matches, partial: false }
  const disk = diskOnce()
  const { files, looked, more } = await filesWithText(root, query, { ...look, enough: MATCHES_MOST * 2, until }, disk)
  // Those git found end with the lines shown; without git, so many files are read and no more.
  const limit = looked ? files.length : 2_000
  const maxFileBytes = 512 * 1024
  let bytesLeft = 32 * 1024 * 1024
  let partial = !!more || files.length > limit
  if (until?.aborted) return { matches, partial: true }
  const matcher = lineMatcher(pattern)
  try {
    for (const path of files.slice(0, limit)) {
      if (until?.aborted) return { matches, partial: true }
      if (!insidePath(path)) continue
      let data: Buffer | null
      try {
        await checkLinks(join(root, path), { given: root, real: root }, disk)
        const real = await realpath(join(root, path))
        if (!insidePath(relative(root, real).split(sep).join('/'))) continue
        const info = await stat(real)
        if (!info.isFile()) continue
        if (info.size > maxFileBytes) { partial = true; continue }
        if (info.size > bytesLeft) return { matches, partial: true }
        data = await readBoundedFile(real, Math.min(maxFileBytes, bytesLeft))
      } catch {
        continue
      }
      if (!data) continue
      bytesLeft -= data.length
      if (data.includes(0)) continue
      const source = data.toString('utf8').replace(/^\uFEFF/, '')
      const hits = await matcher.lines(source, MATCHES_MOST - matches.length)
      if (!hits) return { matches, partial: true }
      if (!hits.length) continue
      const revision = createHash('sha256').update(source).digest('hex')
      matches.push(...hits.map((hit) => ({ path, ...hit, revision })))
      if (matches.length === MATCHES_MOST) return { matches, partial: true }
    }
  } finally {
    matcher.end()
  }
  return { matches, partial }
}

/** The search under way in each window. */
const searching = new Map<number, AbortController>()

/**
 * Finds words for a window, which shows one search at a time: the one it asked for before ends
 * with it, so that the two do not read a large folder side by side.
 */
export async function findFileContentsIn(window: number, folder: unknown, query: unknown, how?: unknown): Promise<FileContentSearch> {
  searching.get(window)?.abort()
  const mine = new AbortController()
  searching.set(window, mine)
  try {
    return await findFileContents(folder, query, how, mine.signal)
  } finally {
    if (searching.get(window) === mine) searching.delete(window)
  }
}
