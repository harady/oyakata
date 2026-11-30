// The past conversations of Claude Code and Codex, from their own files on this computer, for the
// History tab and the jump palette (see history.ts in @oyakata/core for what is read of each).
//
// Kept light: the files are listed (their names and times only) when the list is asked for, the
// newest `limit` of them are read, and of those only a file that changed since it was last read is
// read again: its head and tail, never the whole of it. Nothing runs in between, and nothing is
// watched. A conversation's details (its first prompt in full, its latest turns) are read when
// they are asked for.

import { existsSync } from 'node:fs'
import { open, readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  codexThreadNames,
  firstPromptOf,
  latestTurnsOf,
  pastConversation,
  pastHead,
  pastTail,
  type HistoryVendor,
  type PastConversation,
  type PastHead,
  type PastTail,
  type PastTurn,
} from '@oyakata/core'
import type { FileHandle } from 'node:fs/promises'

/** How many of the newest conversations are read at first, and how many more each time more are asked for. */
export const HISTORY_STEP = 250
const HISTORY_MAX = 5000
/**
 * How much of a file's head is read, more while it has not said all: Claude Code's first prompt is
 * a few lines in, Codex's after what it was told first (its instructions and the folder's), a few
 * hundred KB in. And of its tail: enough for the latest title and question.
 */
const HEADS: Record<HistoryVendor, number[]> = { claude: [32 * 1024, 128 * 1024], codex: [64 * 1024, 256 * 1024, 512 * 1024] }
const TAIL = 64 * 1024
/** For the details: the first prompt in full, and the latest turns. */
const DETAIL = 256 * 1024
/** Files read at once. */
const AT_ONCE = 8
/**
 * A list this new is given again rather than found anew (finding one times every file of every
 * conversation, a few thousand of them): the tab shown again, the palette opened. Refreshing finds it anew.
 */
const FRESH_MS = 30_000
const UUID_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/i

interface Found {
  vendor: HistoryVendor
  file: string
  mtimeMs: number
  size: number
}

const claudeHome = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
const codexHome = () => process.env.CODEX_HOME || join(homedir(), '.codex')

async function dirs(path: string): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => join(path, e.name))
  } catch {
    return []
  }
}
async function files(path: string, keep: (name: string) => boolean): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true })).filter((e) => e.isFile() && keep(e.name)).map((e) => join(path, e.name))
  } catch {
    return []
  }
}

/** Runs `fn` over the items, `n` at a time. */
async function inTurns<T, R>(items: readonly T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i]!)
      }
    }),
  )
  return out
}

/** Every conversation file there is (named and timed only). */
async function findAll(): Promise<Found[]> {
  // Claude Code: one folder per working folder, a file per conversation (a subagent's are in a folder of their own, left out).
  const claudeFiles = (await inTurns(await dirs(join(claudeHome(), 'projects')), 16, (d) => files(d, (n) => UUID_FILE.test(n)))).flat()
  // Codex: by the day it was begun.
  const days = (await inTurns(await dirs(join(codexHome(), 'sessions')), 8, dirs)).flat()
  const codexFiles = (await inTurns((await inTurns(days, 8, dirs)).flat(), 16, (d) => files(d, (n) => n.startsWith('rollout-') && n.endsWith('.jsonl')))).flat()
  const all = [...claudeFiles.map((file) => ({ vendor: 'claude' as const, file })), ...codexFiles.map((file) => ({ vendor: 'codex' as const, file }))]
  const found = await inTurns(all, 32, async (f) => {
    try {
      const st = await stat(f.file)
      return { ...f, mtimeMs: st.mtimeMs, size: st.size }
    } catch {
      return null
    }
  })
  return found.filter((f): f is Found => f !== null)
}

async function readAt(handle: FileHandle, at: number, bytes: number): Promise<string> {
  const buf = Buffer.alloc(bytes)
  const { bytesRead } = await handle.read(buf, 0, bytes, at)
  return buf.subarray(0, bytesRead).toString('utf8')
}

/** What was read of a file: its head is kept while the file only grows (it is only added to). */
interface Kept {
  mtimeMs: number
  size: number
  head: PastHead
  /** The head was read as far as it is read: reading it again tells no more. */
  headFinal: boolean
  tail: PastTail
}
const read = new Map<string, Kept>()
/** The newest conversations, and whether there are older files not read yet. */
export interface PastConversationList {
  conversations: PastConversation[]
  more: boolean
}
let listing: Promise<PastConversationList> | null = null
let last: { at: number; limit: number; list: PastConversationList } | null = null
let listingLimit = 0

async function codexNames(): Promise<Map<string, string>> {
  try {
    return codexThreadNames(await readFile(join(codexHome(), 'session_index.jsonl'), 'utf8'))
  } catch {
    return new Map()
  }
}

async function readOne(f: Found, names: ReadonlyMap<string, string>): Promise<PastConversation | null> {
  const had = read.get(f.file)
  if (had && had.mtimeMs === f.mtimeMs && had.size === f.size) return pastConversation(f.vendor, f.file, had.head, had.tail, f.mtimeMs, names)
  try {
    const handle = await open(f.file, 'r')
    try {
      let head = had && f.size >= had.size && (had.head.done || had.headFinal) ? had.head : null
      let headFinal = head !== null
      for (const bytes of head ? [] : HEADS[f.vendor]) {
        const n = Math.min(bytes, f.size)
        head = pastHead(f.vendor, await readAt(handle, 0, n), n >= f.size)
        headFinal = n >= f.size || bytes === HEADS[f.vendor].at(-1)
        if (head.done || headFinal) break
      }
      const n = Math.min(TAIL, f.size)
      const tail = head!.noOnes ? { id: '', title: '', branch: '', last: '' } : pastTail(f.vendor, await readAt(handle, f.size - n, n), n >= f.size)
      read.set(f.file, { mtimeMs: f.mtimeMs, size: f.size, head: head!, headFinal, tail })
      return pastConversation(f.vendor, f.file, head!, tail, f.mtimeMs, names)
    } finally {
      await handle.close()
    }
  } catch {
    // Gone or unreadable meanwhile: left out.
    read.delete(f.file)
    return null
  }
}

/**
 * The newest conversations, at most `limit` (newest first), and whether there are older files
 * not read yet. Files that hold no conversation (a run no one talked with) are passed over, but no
 * more than a few times `limit` files are read. Asked again while being found, the one finding
 * answers both.
 */
export function listPastConversations(limit: unknown, fresh: unknown = false): Promise<PastConversationList> {
  const n = typeof limit === 'number' && Number.isInteger(limit) && limit > 0 ? Math.min(limit, HISTORY_MAX) : HISTORY_STEP
  if (listing && listingLimit >= n) return listing
  if (fresh !== true && last && last.limit >= n && Date.now() - last.at < FRESH_MS) {
    return Promise.resolve({ conversations: last.list.conversations.slice(0, n), more: last.list.more || last.list.conversations.length > n })
  }
  listingLimit = n
  const p = (async () => {
    const [all, names] = await Promise.all([findAll(), codexNames()])
    const newest = all.sort((a, b) => b.mtimeMs - a.mtimeMs)
    const conversations: PastConversation[] = []
    let at = 0
    while (conversations.length < n && at < newest.length && at < n * 4) {
      const some = newest.slice(at, at + 64)
      at += some.length
      for (const c of await inTurns(some, AT_ONCE, (f) => readOne(f, names))) if (c) conversations.push(c)
    }
    // Only what is listed is kept.
    const listed = new Set(newest.slice(0, at).map((f) => f.file))
    for (const file of read.keys()) if (!listed.has(file)) read.delete(file)
    const list = { conversations: conversations.slice(0, n), more: at < newest.length }
    last = { at: Date.now(), limit: n, list }
    return list
  })()
  listing = p
  void p.finally(() => {
    if (listing === p) listing = null
  })
  return p
}

/** A conversation's details: its first prompt in full and its latest turns. Only of a file listed. */
export async function pastConversationDetails(file: unknown, vendor: unknown): Promise<{ firstPrompt: string; turns: PastTurn[]; folderThere: boolean } | null> {
  const had = typeof file === 'string' ? read.get(file) : undefined
  if (!had || (vendor !== 'claude' && vendor !== 'codex') || !had.head.cwd) return null
  try {
    const handle = await open(file as string, 'r')
    try {
      const size = (await handle.stat()).size
      const n = Math.min(DETAIL, size)
      const head = await readAt(handle, 0, n)
      const tail = n >= size ? head : await readAt(handle, size - n, n)
      return { firstPrompt: firstPromptOf(vendor, head, n >= size), turns: latestTurnsOf(vendor, tail, n >= size), folderThere: existsSync(had.head.cwd) }
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}
