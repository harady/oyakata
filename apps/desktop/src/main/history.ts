// The past conversations of Claude Code, Codex, Grok Build and Antigravity, from their own files on
// this computer, for the History tab and the jump palette (see history.ts in @oyakata/core for what
// is read of each).
//
// Kept light: the files are listed (their names and times only) when the list is asked for, the
// newest `limit` of them are read, and of those only a file that changed since it was last read is
// read again: its head and tail, never the whole of it. Nothing runs in between, and nothing is
// watched. A conversation's details (its first prompt in full, its latest turns) are read when
// they are asked for.

import { existsSync } from 'node:fs'
import { open, readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, normalize } from 'node:path'
import {
  antigravityListed,
  codexThreadNames,
  pastAntigravityConversation,
  pastGrokConversation,
  type AntigravityListed,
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
const HEADS: Record<'claude' | 'codex', number[]> = { claude: [32 * 1024, 128 * 1024], codex: [64 * 1024, 256 * 1024, 512 * 1024] }
/** Of Grok Build's and Antigravity's files: what was said first is near the start (after what they were told). */
const OTHER_HEAD = 64 * 1024
/** Antigravity's list of its conversations is read only up to this size. */
const AGY_LIST_MAX = 4 * 1024 * 1024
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
  /** Antigravity: the conversation as its CLI lists it (its folder and title). */
  listed?: AntigravityListed
}

const claudeHome = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
const codexHome = () => process.env.CODEX_HOME || join(homedir(), '.codex')
const grokHome = () => process.env.GROK_HOME || join(homedir(), '.grok')
/** Antigravity's CLI keeps its own beside its editor's, in `~/.gemini` (a test points it at its own). */
const antigravityHome = () => process.env.OYAKATA_ANTIGRAVITY_HOME || join(homedir(), '.gemini', 'antigravity-cli')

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
  // Grok Build: one folder per working folder, a folder per conversation, what was said in it.
  const grokFiles = (await inTurns(await dirs(join(grokHome(), 'sessions')), 16, dirs)).flat().map((d) => join(d, 'chat_history.jsonl'))
  const all: { vendor: HistoryVendor; file: string; listed?: AntigravityListed }[] = [
    ...claudeFiles.map((file) => ({ vendor: 'claude' as const, file })),
    ...codexFiles.map((file) => ({ vendor: 'codex' as const, file })),
    ...grokFiles.map((file) => ({ vendor: 'grok' as const, file })),
    // Antigravity: those its CLI lists, each with what was said in it.
    ...(await antigravityList()).map((listed) => ({ vendor: 'antigravity' as const, file: join(antigravityHome(), 'brain', listed.id, '.system_generated', 'logs', 'transcript.jsonl'), listed })),
  ]
  const found = await inTurns(all, 32, async (f) => {
    try {
      const st = await stat(f.file)
      // Grok Build's title and times are in its summary, beside: changed when either is.
      const summary = f.vendor === 'grok' ? await stat(join(dirname(f.file), 'summary.json')).catch(() => null) : null
      return { ...f, mtimeMs: Math.max(st.mtimeMs, summary?.mtimeMs ?? 0), size: st.size + (summary?.size ?? 0) }
    } catch {
      return null
    }
  })
  return found.filter((f): f is Found => f !== null)
}

/** Said once: Antigravity's list could not be read (its form changed, say). */
let agyListUnread = false

/**
 * The conversations Antigravity's CLI lists (`cache/conversation_metadata.json`). It says nothing of
 * its form, so one it can no longer be read as lists none of its conversations, and the log says so
 * once, rather than wrong ones; the other agents' are listed as ever.
 */
async function antigravityList(): Promise<AntigravityListed[]> {
  const path = join(antigravityHome(), 'cache', 'conversation_metadata.json')
  let text: string
  try {
    if ((await stat(path)).size > AGY_LIST_MAX) throw new Error('too large')
    text = await readFile(path, 'utf8')
  } catch {
    // None there: Antigravity is not used here.
    return []
  }
  const listed = antigravityListed(text)
  if (!listed.length && text.trim().length > 2 && !agyListUnread) {
    agyListUnread = true
    console.warn('History: Antigravity\'s list of its conversations could not be read; its conversations are not listed.')
  }
  return listed.map((l) => ({ ...l, cwd: normalize(l.cwd) }))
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
/** Grok Build's and Antigravity's conversations as last read, while their files stay the same. */
const readOther = new Map<string, { mtimeMs: number; size: number; conversation: PastConversation | null }>()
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

/** A conversation of Grok Build or Antigravity: its file's head (and Grok Build's summary beside it). */
async function readOther1(f: Found): Promise<PastConversation | null> {
  const had = readOther.get(f.file)
  if (had && had.mtimeMs === f.mtimeMs && had.size === f.size) return had.conversation
  try {
    const handle = await open(f.file, 'r')
    let head: string
    let whole: boolean
    try {
      const size = (await handle.stat()).size
      whole = size <= OTHER_HEAD
      head = await readAt(handle, 0, Math.min(OTHER_HEAD, size))
    } finally {
      await handle.close()
    }
    const conversation =
      f.vendor === 'grok'
        ? pastGrokConversation(f.file, await readFile(join(dirname(f.file), 'summary.json'), 'utf8'), head, whole, f.mtimeMs)
        : f.listed
          ? pastAntigravityConversation(f.listed, f.file, head, whole, f.mtimeMs)
          : null
    readOther.set(f.file, { mtimeMs: f.mtimeMs, size: f.size, conversation })
    return conversation
  } catch {
    readOther.delete(f.file)
    return null
  }
}

async function readOne(f: Found, names: ReadonlyMap<string, string>): Promise<PastConversation | null> {
  if (f.vendor === 'grok' || f.vendor === 'antigravity') return readOther1(f)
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
    for (const file of readOther.keys()) if (!listed.has(file)) readOther.delete(file)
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
  if (vendor !== 'claude' && vendor !== 'codex' && vendor !== 'grok' && vendor !== 'antigravity') return null
  // Only of a file listed, as it was listed.
  const cwd = typeof file !== 'string' ? '' : vendor === 'grok' || vendor === 'antigravity' ? (readOther.get(file)?.conversation?.cwd ?? '') : (read.get(file)?.head.cwd ?? '')
  if (!cwd) return null
  try {
    const handle = await open(file as string, 'r')
    try {
      const size = (await handle.stat()).size
      const n = Math.min(DETAIL, size)
      const head = await readAt(handle, 0, n)
      const tail = n >= size ? head : await readAt(handle, size - n, n)
      return { firstPrompt: firstPromptOf(vendor, head, n >= size), turns: latestTurnsOf(vendor, tail, n >= size), folderThere: existsSync(cwd) }
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}
