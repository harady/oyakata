// The past conversations of Claude Code, Codex, Grok Build and Antigravity, from their own files on
// this computer. The history worker keeps disk enumeration and transcript parsing off the main
// process's event loop.
//
// Kept light: the files are listed (their names and times only) when the list is asked for, the
// newest `limit` of them are read, and of those only a file that changed since it was last read is
// read again: its head and tail, never the whole of it. Nothing runs in between, and nothing is
// watched. Details are read when asked for, from a conversation previously returned in a list.

import { existsSync } from 'node:fs'
import { lstat, open, readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, normalize } from 'node:path'
import { parentPort } from 'node:worker_threads'
import {
  antigravityListed,
  codexThreadNames,
  HISTORY_VENDORS,
  isValidVendorSessionId,
  isNetworkPath,
  pastAntigravityConversation,
  pastGrokConversation,
  type AntigravityListed,
  firstPromptOf,
  latestTurnsOf,
  conversationTitled,
  pastConversation,
  pastConversationIn,
  pastConversationMetadata,
  pastHead,
  pastKept,
  pastTail,
  type HistoryVendor,
  type PastConversation,
  type PastHead,
  type PastTail,
  type PastConversationDetails,
  type PastTranscript,
} from '@oyakata/core'
import { HISTORY_MAX } from '../shared/api.ts'
import { searchBodies, searchFiles } from './historySearch.ts'
import type { FileHandle } from 'node:fs/promises'
import type { HistoryRequest, HistoryResponse, PastConversationList, PastFind, PastFound } from './history'
import { claudeHome, claudeHomes, codexHome, codexHomes, grokHome, setAccountHomes, type AccountHomes } from './vendorHome.ts'

const DEFAULT_LIMIT = 32
// Parsed files kept: as many as a list may have. With fewer, a longer list read from its start pushes
// out each one just before it is asked for again, and every "Show more" reads all the files anew.
const CACHE_MAX = HISTORY_MAX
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
  revision: string
  /** The folder of the account it was had with, when not the usual one. */
  account?: string
  /** Antigravity: the conversation as its CLI lists it (its folder and title). */
  listed?: AntigravityListed
}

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

const accountOf = (home: string, usual: string): { account?: string } => (home === usual ? {} : { account: home })

/** Every conversation file there is (named and timed only). */
async function findAll(vendors: readonly HistoryVendor[]): Promise<Found[]> {
  const all: Pick<Found, 'vendor' | 'file' | 'listed' | 'account'>[] = []
  if (vendors.includes('claude')) {
    // One folder per working folder; reading top-level files skips subagents' conversations.
    for (const home of claudeHomes()) {
      const paths = await inTurns(await dirs(join(home, 'projects')), 16, (d) => files(d, (n) => UUID_FILE.test(n)))
      for (const file of paths.flat()) all.push({ vendor: 'claude', file, ...accountOf(home, claudeHome()) })
    }
  }
  if (vendors.includes('codex')) {
    for (const home of codexHomes()) {
      const years = await dirs(join(home, 'sessions'))
      const months = (await inTurns(years, 8, dirs)).flat()
      const days = (await inTurns(months, 8, dirs)).flat()
      const paths = await inTurns(days, 16, (d) => files(d, (n) => n.startsWith('rollout-') && n.endsWith('.jsonl')))
      for (const file of paths.flat()) all.push({ vendor: 'codex', file, ...accountOf(home, codexHome()) })
    }
  }
  if (vendors.includes('grok')) {
    const paths = await inTurns(await dirs(join(grokHome(), 'sessions')), 16, dirs)
    for (const dir of paths.flat()) all.push({ vendor: 'grok', file: join(dir, 'chat_history.jsonl') })
  }
  if (vendors.includes('antigravity')) {
    for (const listed of await antigravityList()) {
      all.push({ vendor: 'antigravity', file: join(antigravityHome(), 'brain', listed.id, '.system_generated', 'logs', 'transcript.jsonl'), listed })
    }
  }
  const found = await inTurns(all, 32, async (f) => {
    try {
      const st = await stat(f.file)
      // Grok Build's title and times are in its summary, beside: changed when either is.
      const summary = f.vendor === 'grok' ? await stat(join(dirname(f.file), 'summary.json')).catch(() => null) : null
      const revision = JSON.stringify([st.mtimeMs, st.size, summary?.mtimeMs, summary?.size, f.listed])
      return { ...f, mtimeMs: Math.max(st.mtimeMs, summary?.mtimeMs ?? 0), size: st.size, revision }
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

interface Kept {
  revision: string
  head: PastHead
  tail: PastTail
}
const read = new Map<string, Kept>()
/** Grok Build's and Antigravity's conversations as last read, while their files stay the same. */
const readOther = new Map<string, { revision: string; conversation: PastConversation | null }>()
const listedFiles = new Map<string, Pick<PastConversation, 'vendor' | 'cwd'>>()
/** The list as last given, and what a longer one goes on from: the files found, newest first, how many of them are read, and Codex's names. */
interface Listing {
  list: PastConversationList
  found: readonly Found[]
  read: number
  names: ReadonlyMap<string, string>
}
let last: (Listing & { at: number; limit: number; key: string }) | null = null

function remember<T>(entries: Map<string, T>, file: string, value: T, max: number): T {
  entries.delete(file)
  entries.set(file, value)
  if (entries.size > max) entries.delete(entries.keys().next().value!)
  return value
}

async function codexNames(): Promise<Map<string, string>> {
  const texts = await Promise.all(codexHomes().map((home) => readFile(join(home, 'session_index.jsonl'), 'utf8').catch(() => '')))
  return new Map(texts.flatMap((text) => [...codexThreadNames(text)]))
}

/** A conversation of Grok Build or Antigravity: its file's head (and Grok Build's summary beside it). */
async function readOther1(f: Found): Promise<PastConversation | null> {
  const had = readOther.get(f.file)
  if (had?.revision === f.revision) return remember(readOther, f.file, had, CACHE_MAX).conversation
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
    remember(readOther, f.file, { revision: f.revision, conversation }, CACHE_MAX)
    return conversation
  } catch {
    readOther.delete(f.file)
    return null
  }
}

async function readOne(f: Found, names: ReadonlyMap<string, string>): Promise<PastConversation | null> {
  const c = await readFound(f, names)
  return c && f.account ? { ...c, accountFolder: f.account } : c
}

async function readFound(f: Found, names: ReadonlyMap<string, string>): Promise<PastConversation | null> {
  if (f.vendor !== 'claude' && f.vendor !== 'codex') return readOther1(f)
  const had = read.get(f.file)
  if (had?.revision === f.revision) {
    remember(read, f.file, had, CACHE_MAX)
    return pastConversation(f.vendor, f.file, had.head, had.tail, f.mtimeMs, names)
  }
  try {
    const handle = await open(f.file, 'r')
    try {
      let head: PastHead | undefined
      for (const bytes of HEADS[f.vendor]) {
        const n = Math.min(bytes, f.size)
        head = pastHead(f.vendor, await readAt(handle, 0, n), n >= f.size)
        if (head.done || n >= f.size) break
      }
      const n = Math.min(TAIL, f.size)
      const tail = head!.noOnes ? { id: '', title: '', branch: '', last: '' } : pastTail(f.vendor, await readAt(handle, f.size - n, n), n >= f.size)
      const kept = pastKept(head!, tail)
      remember(read, f.file, { revision: f.revision, ...kept }, CACHE_MAX)
      return pastConversation(f.vendor, f.file, kept.head, kept.tail, f.mtimeMs, names)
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
 * more than four times the limit are read.
 */
async function listPastConversations(limit: unknown, fresh: unknown, selection: unknown): Promise<PastConversationList> {
  const n = typeof limit === 'number' && Number.isInteger(limit) && limit > 0 ? Math.min(limit, HISTORY_MAX) : DEFAULT_LIMIT
  const vendors = Array.isArray(selection) ? HISTORY_VENDORS.filter((vendor) => selection.includes(vendor)) : HISTORY_VENDORS
  if (!vendors.length) return { conversations: [], more: false }
  const key = [...vendors, ...claudeHomes(), ...codexHomes()].join('\n')
  const had = fresh !== true && last && key === last.key && Date.now() - last.at < FRESH_MS ? last : null
  if (had && had.limit >= n) {
    return { conversations: had.list.conversations.slice(0, n), more: had.list.more || had.list.conversations.length > n }
  }
  // A longer list goes on where the one before stopped, and is as old as that one: the files are not found anew.
  const listing = await readNewest(n, vendors, had ?? undefined)
  // One forgotten meanwhile (deleted) is not brought back by what was read before that.
  if (!had || last === had) last = { ...listing, at: had?.at ?? Date.now(), limit: n, key }
  return listing.list
}

async function readNewest(n: number, vendors: readonly HistoryVendor[], from?: Listing): Promise<Listing> {
  const [newest, names] = from ? [from.found, from.names] : await Promise.all([
    findAll(vendors).then((all) => all.sort((a, b) => b.mtimeMs - a.mtimeMs)),
    vendors.includes('codex') ? codexNames() : new Map<string, string>(),
  ])
  const conversations = [...(from?.list.conversations ?? [])]
  const end = Math.min(newest.length, n * 4)
  let at = from?.read ?? 0
  while (conversations.length < n && at < end) {
    const batchSize = Math.min(64, n - conversations.length, end - at)
    const some = newest.slice(at, at + batchSize)
    at += some.length
    for (const c of await inTurns(some, AT_ONCE, (f) => readOne(f, names))) if (c) conversations.push(c)
  }
  return { list: { conversations, more: at < newest.length && n < HISTORY_MAX }, found: newest, read: at, names }
}

/**
 * For `oyakata search`: of the newest conversations, those had in the folders with the words in
 * their title or their text. The History tab's own list is left as it is: its search goes by it.
 */
async function findConversations(find: PastFind, list: PastConversationList): Promise<PastFound> {
  const here = list.conversations.filter((c) => pastConversationIn(c, find.folders) && !(find.own?.vendor === c.vendor && find.own.id === c.id))
  const titled = here.filter((c) => conversationTitled(c, find.word))
  const others = new Map(here.filter((c) => !titled.includes(c)).map((c) => [c.file, c]))
  const { matches, stopped } = await searchFiles([...others.keys()], find.word, find.max)
  const found = [...titled.map((conversation) => ({ conversation })), ...matches.map((m) => ({ conversation: others.get(m.file)!, snippet: m.snippet }))]
  return { found: found.sort((a, b) => b.conversation.updatedAt - a.conversation.updatedAt), ...(stopped ? { stopped } : {}), older: list.more }
}

/** A conversation's details: its first prompt in full and its latest turns. Only of a file listed. */
async function pastConversationDetails(file: unknown, vendor: unknown): Promise<PastConversationDetails | null> {
  if (typeof file !== 'string') return null
  const listed = listedFiles.get(file)
  if (!listed || listed.vendor !== vendor) return null
  try {
    const handle = await open(file, 'r')
    try {
      const size = (await handle.stat()).size
      const n = Math.min(DETAIL, size)
      const head = await readAt(handle, 0, n)
      const tail = n >= size ? head : await readAt(handle, size - n, n)
      const whole = n >= size
      return { firstPrompt: firstPromptOf(listed.vendor, head, whole), turns: latestTurnsOf(listed.vendor, tail, whole),
        folderThere: existsSync(listed.cwd), ...pastConversationMetadata(listed.vendor, tail, whole) }
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}

/** Claude Code's folders of conversations, one per working folder, of every account. */
async function claudeProjects(): Promise<{ project: string; account?: string }[]> {
  const all = await Promise.all(claudeHomes().map(async (home) => (await dirs(join(home, 'projects'))).map((project) => ({ project, ...accountOf(home, claudeHome()) }))))
  return all.flat()
}

/** A CLI resume can name an older conversation that was never shown in the history list. */
async function findPastClaudeConversation(id: string): Promise<PastConversation | null> {
  if (!UUID_FILE.test(id + '.jsonl')) return null
  const projects = await claudeProjects()
  const found = await inTurns(projects, 16, async ({ project, account }) => {
    const file = join(project, id + '.jsonl')
    const metadata = await lstat(file).catch(() => null)
    if (!metadata?.isFile()) return null
    const { mtimeMs, size } = metadata
    const c = await readOne({ vendor: 'claude', file, mtimeMs, size, account, revision: JSON.stringify([mtimeMs, size]) }, new Map())
    return c && c.id.toLowerCase() === id && isAbsolute(c.cwd) && !isNetworkPath(c.cwd) && existsSync(c.cwd) ? { ...c, id } : null
  })
  return found.filter((c): c is PastConversation => c !== null).sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null
}

const DERIVED = Buffer.from('"derived-from"')
const SCAN_BLOCK = 4 * 1024 * 1024
const LINE_MAX = 1024 * 1024
/** The first launch source a derived-from line names, or ''. */
function launchSourceIn(line: string): string {
  try {
    const o = JSON.parse(line) as { type?: unknown; sessions?: unknown }
    if (o.type !== 'derived-from' || !Array.isArray(o.sessions)) return ''
    const found = (o.sessions as { via?: unknown; id?: unknown }[]).find((x) => x && typeof x === 'object' && x.via === 'launch' && isValidVendorSessionId(x.id))
    return found ? (found.id as string) : ''
  } catch {
    return ''
  }
}
/**
 * Where a conversation was launched from. A record can be 100 MB, and says so anywhere in it (after a
 * resume), so it is searched as bytes for the marker, and only a line with the marker is parsed. Stops
 * at the first one; the caller keeps the answer and never asks again.
 */
async function launchParentOf(vendorSessionId: unknown): Promise<string | null> {
  if (typeof vendorSessionId !== 'string' || !UUID_FILE.test(vendorSessionId + '.jsonl')) return null
  const projects = await claudeProjects()
  const files = await inTurns(projects, 16, async ({ project }) => {
    const file = join(project, vendorSessionId + '.jsonl')
    return (await lstat(file).catch(() => null))?.isFile() ? file : null
  })
  const file = files.find((f): f is string => f !== null)
  if (!file) return null
  const handle = await open(file, 'r')
  try {
    const size = (await handle.stat()).size
    let carry: Buffer = Buffer.alloc(0)
    for (let at = 0; at < size; at += SCAN_BLOCK) {
      const block = Buffer.alloc(Math.min(SCAN_BLOCK, size - at))
      const { bytesRead } = await handle.read(block, 0, block.length, at)
      const data = Buffer.concat([carry, block.subarray(0, bytesRead)])
      const last = data.lastIndexOf(10)
      const whole = at + bytesRead >= size ? data.length : last + 1
      for (let from = 0; ; ) {
        const hit = data.indexOf(DERIVED, from)
        if (hit < 0 || hit >= whole) break
        const start = data.lastIndexOf(10, hit) + 1
        const end = data.indexOf(10, hit)
        const stop = end < 0 || end > whole ? whole : end
        if (stop - start <= LINE_MAX) {
          const found = launchSourceIn(data.toString('utf8', start, stop))
          if (found) return found
        }
        from = stop + 1
      }
      carry = whole < data.length && data.length - whole <= LINE_MAX ? Buffer.from(data.subarray(whole)) : Buffer.alloc(0)
    }
    return ''
  } finally {
    await handle.close()
  }
}

/** Reads the recent part of a transcript already listed by this worker. */
async function pastTranscript(file: unknown, vendor: unknown): Promise<PastTranscript | null> {
  if (typeof file !== 'string') return null
  const listed = listedFiles.get(file)
  if (!listed || listed.vendor !== vendor) return null
  const handle = await open(file, 'r')
  try {
    const size = (await handle.stat()).size
    const bytes = Math.min(DETAIL, size)
    const text = await readAt(handle, size - bytes, bytes)
    const truncated = bytes < size
    const lineStart = truncated ? text.indexOf('\n') + 1 : 0
    const lines = text.slice(lineStart)
    // A final record can fill the entire sample. If there are no later records, keep its tail.
    return { text: lineStart > 0 && !lines.trim() ? text : lines, truncated }
  } finally {
    await handle.close()
  }
}

/**
 * The conversation to remove, when this worker listed its file (never a path from a window that it
 * did not list). Only the single-file records of Claude Code and Codex: the other agents keep theirs
 * in places shared with other conversations. The window's process does the removing (the trash, or
 * the agent's own command); the worker forgets the file afterwards.
 */
async function removableConversation(file: unknown, vendor: unknown): Promise<{ target: { file: string; vendor: HistoryVendor } | null }> {
  if (typeof file !== 'string') return { target: null }
  const listed = listedFiles.get(file)
  if (!listed || listed.vendor !== vendor || (vendor !== 'claude' && vendor !== 'codex') || !file.endsWith('.jsonl')) return { target: null }
  return { target: { file, vendor } }
}

function forgetConversation(file: unknown): { forgotten: true } {
  if (typeof file === 'string') {
    listedFiles.delete(file)
    read.delete(file)
    readOther.delete(file)
    last = null
  }
  return { forgotten: true }
}

// Serialize list requests so they can share the cache safely. Already listed details can be
// read while a larger list is in progress.
let listQueue = Promise.resolve()
// One search asked for by a command at a time: several agents asking at once do not read the disk together.
let findQueue: Promise<unknown> = Promise.resolve()
const port = parentPort!
port.on('message', ({ id, request, homes }: { id: number; request: HistoryRequest; homes: AccountHomes }) => {
  setAccountHomes(homes)
  const respond = (result: HistoryResponse) => port.postMessage({ id, result })
  const fail = () => port.postMessage({ id })
  if (request.kind === 'search') {
    const chosen = Array.isArray(request.vendors) ? request.vendors : HISTORY_VENDORS
    const files = (last?.list.conversations ?? []).filter((c) => chosen.includes(c.vendor)).map((c) => c.file)
    void searchBodies(files, request.word).then(respond, fail)
    return
  }
  if (request.kind === 'find') {
    const { find } = request
    findQueue = findQueue.then(async () => {
      const listing = listQueue.then(async () => (await readNewest(find.newest, find.vendors)).list)
      listQueue = listing.then(() => undefined, () => undefined)
      respond(await findConversations(find, await listing))
    }).catch(fail)
    return
  }
  if (request.kind === 'details') {
    void pastConversationDetails(request.file, request.vendor).then(respond, fail)
    return
  }
  if (request.kind === 'launch-parent') {
    void launchParentOf(request.vendorSessionId).then((launchParent) => respond({ launchParent }), fail)
    return
  }
  if (request.kind === 'removable') {
    void removableConversation(request.file, request.vendor).then(respond, fail)
    return
  }
  if (request.kind === 'forget') {
    respond(forgetConversation(request.file))
    return
  }
  if (request.kind === 'transcript') {
    void pastTranscript(request.file, request.vendor).then(respond, fail)
    return
  }
  listQueue = listQueue.then(async () => {
    if (request.kind === 'find-claude') {
      respond(await findPastClaudeConversation(request.vendorSessionId))
      return
    }
    const list = await listPastConversations(request.limit, request.fresh, request.vendors)
    for (const { file, vendor, cwd } of list.conversations) remember(listedFiles, file, { vendor, cwd }, HISTORY_MAX)
    respond(list)
  }).catch(fail)
})
