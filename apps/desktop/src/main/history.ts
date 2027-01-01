import { realpath, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'
import { Worker } from 'node:worker_threads'
import { foldersOfConversations, type HistoryVendor, type PastConversation, type PastConversationDetails, type PastTranscript } from '@oyakata/core'
import { HISTORY_MAX } from '../shared/api'
import { keptConversations } from './acpHistory'
import { historyListed, type ListedFile } from './historyListed'
import { isTestRun } from './hiddenRun'
import { historyTogether } from './historyTogether'
import { isLocalPath } from './pathChecks'
import { accountHomes } from './vendorHome'

export interface PastConversationList {
  conversations: PastConversation[]
  more: boolean
}

export interface PastBodySearch {
  matches: import('../shared/api').HistoryMatch[]
  /** False when it stopped before the last conversation (a newer search, or the time limit). */
  complete: boolean
  /** Why it stopped early: enough conversations found, or the time limit (none for a newer search). */
  stopped?: 'matches' | 'time'
}

/** What `oyakata search` asks for (see cliSearch.ts). */
export interface PastFind {
  word: string
  vendors: readonly HistoryVendor[]
  /** Only those had in one of these folders; null is everywhere. */
  folders: readonly string[] | null
  /** The conversation that asks, left out. */
  own: { vendor: string; id: string } | null
  /** How many conversations of this computer, the newest, are looked at. */
  newest: number
  /** How many are looked for. */
  max: number
}

export interface PastFound {
  /** Newest first; no snippet for one found by its title or what was asked. */
  found: { conversation: PastConversation; snippet?: string }[]
  stopped?: 'matches' | 'time'
  /** There are older conversations that were not looked at. */
  older: boolean
}

export type HistoryResponse = PastFound | { launchParent: string | null } | PastConversationList | PastConversationDetails | PastTranscript | PastConversation | { target: { file: string; vendor: HistoryVendor } | null } | { forgotten: true } | PastBodySearch | null
export type HistoryRequest =
  | { kind: 'list'; limit: unknown; fresh: unknown; vendors?: unknown }
  | { kind: 'search'; word: string; files: string[] }
  | { kind: 'find'; find: PastFind }
  // `listed`: the app's own record of the file, for a worker started since it was listed.
  | { kind: 'details'; file: unknown; vendor: unknown; listed?: ListedFile }
  | { kind: 'transcript'; file: unknown; vendor: unknown; listed?: ListedFile }
  | { kind: 'removable'; file: unknown; vendor: unknown; listed?: ListedFile }
  | { kind: 'forget'; file: unknown }
  | { kind: 'find-claude'; vendorSessionId: string }
  | { kind: 'launch-parent'; vendorSessionId: unknown }

const listed = historyListed(HISTORY_MAX)
let worker: Worker | null = null
let nextId = 0
const pending = new Map<number, (result: HistoryResponse | undefined) => void>()

/**
 * Asked nothing for this long, the worker is stopped and its memory given back; it starts again
 * when the history is asked for. Long enough to keep what it has read for a look through the list.
 */
const REST_MS = (isTestRun() && Number(process.env.OYAKATA_TEST_HISTORY_REST_MS)) || 5 * 60_000
let restTimer: ReturnType<typeof setTimeout> | null = null

function restWhenIdle(): void {
  if (restTimer) clearTimeout(restTimer)
  restTimer = null
  if (!worker || pending.size) return
  restTimer = setTimeout(() => {
    restTimer = null
    const current = worker
    if (!current || pending.size) return
    worker = null
    void current.terminate()
  }, REST_MS)
  restTimer.unref()
}

/**
 * How much the worker sets aside for what it makes, in MB. A search makes short-lived text of all it
 * reads: with V8's own, larger share, the worker held on to tens of MB of it after the search.
 */
const YOUNG_MB = 4

function historyWorker(): Worker {
  if (worker) return worker
  const current = new Worker(join(__dirname, 'history-worker.js'), { resourceLimits: { maxYoungGenerationSizeMb: YOUNG_MB } })
  const stopped = () => {
    if (worker !== current) return
    worker = null
    for (const resolve of pending.values()) resolve(undefined)
    pending.clear()
  }
  current.on('error', (err) => {
    console.warn('History worker failed:', err instanceof Error ? err.message : err)
    stopped()
  })
  current.on('exit', stopped)
  current.on('message', ({ id, result }: { id: number; result?: HistoryResponse }) => {
    pending.get(id)?.(result)
    pending.delete(id)
    restWhenIdle()
  })
  // The worker has no background work and must not keep the app alive after quit.
  current.unref()
  worker = current
  return current
}

async function ask(request: HistoryRequest): Promise<HistoryResponse | undefined> {
  const id = ++nextId
  try {
    const current = historyWorker()
    return await new Promise((resolve) => {
      current.postMessage({ id, request, homes: accountHomes() })
      pending.set(id, resolve)
    })
  } catch (err) {
    console.warn('History request failed:', err instanceof Error ? err.message : err)
    return undefined
  }
}

/** `caller`: the window or page whose text search goes by this list. */
export async function listPastConversations(limit: unknown, fresh: unknown, vendors?: unknown, caller?: string): Promise<PastConversationList> {
  const result = await ask({ kind: 'list', limit, fresh, vendors })
  const asked = keptConversations(vendors)
  const files = result && 'conversations' in result ? result : { conversations: [], more: false }
  listed.note(files.conversations, vendors, caller)
  return historyTogether(files, asked, limit)
}

/** The caller's listed conversations (of the agents chosen) with  in their text, newest first, each with a snippet. */
export async function searchPastConversations(word: unknown, vendors: unknown, caller: string): Promise<PastBodySearch> {
  if (typeof word !== 'string' || word.trim().length < 2 || word.length > 200) return { matches: [], complete: true }
  const result = await ask({ kind: 'search', word, files: listed.searched(caller, vendors) })
  return result && 'matches' in result ? result : { matches: [], complete: false }
}

/** Past conversations with words in their title or text, newest first; null when the looking failed. */
export async function findPastConversations(find: PastFind): Promise<PastFound | null> {
  const result = await ask({ kind: 'find', find })
  return result && 'found' in result ? result : null
}

export async function pastConversationDetails(file: unknown, vendor: unknown): Promise<PastConversationDetails | null> {
  const result = await ask({ kind: 'details', file, vendor, listed: listed.file(file) })
  return result && 'turns' in result ? result : null
}

/**
 * Removes a listed conversation, as `remove` does for its file; false when it was not one of the
 * listed single-file records or `remove` failed. The list forgets it afterwards.
 */
export async function deletePastConversation(file: unknown, vendor: unknown, remove: (target: { file: string; vendor: HistoryVendor }) => Promise<boolean>): Promise<boolean> {
  const result = await ask({ kind: 'removable', file, vendor, listed: listed.file(file) })
  const target = result && 'target' in result ? result.target : null
  if (!target) return false
  const removed = await remove(target).catch((err) => {
    console.warn('Removing a conversation failed:', err instanceof Error ? err.message : err)
    return false
  })
  if (!removed) return false
  listed.forget(target.file)
  await ask({ kind: 'forget', file: target.file })
  return true
}

export async function findPastClaudeConversation(vendorSessionId: string): Promise<PastConversation | null> {
  const result = await ask({ kind: 'find-claude', vendorSessionId })
  return result && 'vendor' in result ? result : null
}

/** Where a Claude Code conversation was launched from (a vendor session ID, '' when not), or null when its record is not found. */
export async function launchParentOf(vendorSessionId: unknown): Promise<string | null> {
  const result = await ask({ kind: 'launch-parent', vendorSessionId })
  return result && 'launchParent' in result ? result.launchParent : null
}

export async function pastTranscript(file: unknown, vendor: unknown): Promise<PastTranscript | null> {
  const result = await ask({ kind: 'transcript', file, vendor, listed: listed.file(file) })
  return result && 'truncated' in result ? result : null
}

/**
 * Folders the agents' recent conversations were begun in that are still there, newest first, for
 * the New session page (read only). Not a folder on another computer: Windows would connect to it.
 * Nor one in the temporary folder, where other tools run their agents on files they throw away.
 */
export async function recentAgentFolders(limit = 8): Promise<string[]> {
  const { conversations } = await listPastConversations(150, false, ['claude', 'codex'])
  const temp = await realpath(tmpdir()).catch(() => tmpdir())
  const out: string[] = []
  for (const folder of foldersOfConversations(conversations)) {
    if (!isLocalPath(folder)) continue
    if (!(await stat(folder).then((s) => s.isDirectory(), () => false))) continue
    // By where it really is: a short name or a link may stand for the temporary folder.
    const fromTemp = relative(temp, await realpath(folder).catch(() => folder))
    if (!isAbsolute(fromTemp) && fromTemp.split(sep)[0] !== '..') continue
    out.push(folder)
    if (out.length === limit) break
  }
  return out
}
