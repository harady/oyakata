// Reads the agents' conversation records for the usage breakdown, off the main process (see
// usageReader.ts): started when the breakdown opens, stopped when it closes. What it counted is kept
// in a file of the app's own, so the next time only what is new is read.
//
// It also runs on another machine, started there by the helper sent with the host (see
// usageElsewhere.ts): there it keeps its counts beside the host's, and says what it counted.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parentPort, threadId } from 'node:worker_threads'
import { antigravityListed } from '@oyakata/core'
import {
  emptyUsageCache,
  listUsageRecords,
  readUsageRecord,
  tidyUsageCache,
  usageByConversation,
  usageBySession,
  usageProgress,
  usageRecordChanged,
  USAGE_READ_BYTES_PER_SECOND,
  type ConversationUse,
  type UsagePass,
  type UsageReadCache,
} from './usageReader'
import { antigravityHome, claudeHomes, codexHomes, setAccountHomes, type AccountHomes } from './vendorHome'
import type { UsageWorkerReply, UsageWorkerRequest } from './usageBreakdown'

/** How far back records are read: the longest time the breakdown shows. */
const READ_BACK_MS = 31 * 24 * 3_600_000
/** How often what was counted is written down while reading. */
const SAVE_EVERY_MS = 15_000

let cache: UsageReadCache | null = null
let file = ''
let reading: Promise<void> | null = null
let stopped = false
let pass: UsagePass | null = null
/** What other machines counted, by their names. */
let elsewhere: Record<string, ConversationUse[]> = {}

async function load(path: string): Promise<UsageReadCache> {
  try {
    const kept = JSON.parse(await readFile(path, 'utf8')) as UsageReadCache
    if (kept?.version === 2 && kept.records && typeof kept.records === 'object') return kept
  } catch {
    // None yet, or not readable: counted again.
  }
  return emptyUsageCache()
}

async function save(): Promise<void> {
  if (!cache || !file) return
  // A file of its own: a worker still writing down its counts after the breakdown closed and opened
  // again does not write into the same one as the next.
  const part = `${file}.${process.pid}.${threadId}.part`
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  await writeFile(part, JSON.stringify(tidyUsageCache(cache, Date.now())), { mode: 0o600 })
  await rename(part, file)
}

/** Antigravity's conversations' folders, by their IDs: its records do not say them, its own list does. */
async function antigravityFolders(): Promise<Map<string, string>> {
  try {
    const listed = antigravityListed(await readFile(join(antigravityHome(), 'cache', 'conversation_metadata.json'), 'utf8'))
    return new Map(listed.map((c) => [c.id, c.cwd]))
  } catch {
    return new Map()
  }
}

async function readAll(homes: AccountHomes): Promise<void> {
  setAccountHomes(homes)
  cache ??= await load(file)
  const now = Date.now()
  const records = await listUsageRecords({ claude: claudeHomes(), codex: codexHomes(), antigravity: [antigravityHome()] }, now - READ_BACK_MS)
  const due = records.filter((r) => usageRecordChanged(r, cache!.records[r.key]))
  const folders = await antigravityFolders()
  // Those read before the list named them, too.
  for (const read of Object.values(cache.records)) if (read.vendor === 'antigravity') read.cwd ??= folders.get(read.session)
  pass = { listedAt: Date.now(), changedAt: due.map((r) => r.mtimeMs), readAt: [] }
  let savedAt = Date.now()
  const pace = { bytesPerSecond: USAGE_READ_BYTES_PER_SECOND, stopped: () => stopped }
  for (const record of due) {
    if (stopped) break
    try {
      const read = (cache.records[record.key] = await readUsageRecord(record, cache.records[record.key], pace))
      if (read.vendor === 'antigravity') read.cwd ??= folders.get(read.session)
    } catch {
      // Gone or unreadable as it was read: left for next time.
    }
    // Stopped in the middle of it, it is not read.
    if (!stopped) pass.readAt.push(Date.now())
    if (Date.now() - savedAt > SAVE_EVERY_MS) {
      await save().catch(() => undefined)
      savedAt = Date.now()
    }
  }
  await save().catch(() => undefined)
}

const reply = (message: UsageWorkerReply) => parentPort?.postMessage(message)

parentPort?.on('message', (message: UsageWorkerRequest) => {
  if (message.type === 'read') {
    file = message.file
    stopped = false
    // Reading from now on, for whoever asks before the records are even listed: not "nothing was used".
    if (!reading) pass = null
    reading ??= readAll(message.homes).finally(() => (reading = null))
  } else if (message.type === 'stop') {
    stopped = true
    void (reading ?? Promise.resolve()).then(() => reply({ type: 'stopped' }))
  } else if (message.type === 'counted') {
    void (reading ?? Promise.resolve()).then(() => {
      if (!stopped && cache) reply({ type: 'counted', used: usageByConversation(cache, Date.now() - READ_BACK_MS) })
    })
  } else if (message.type === 'elsewhere') {
    elsewhere = message.used
  } else if (message.type === 'ask') {
    reply({ type: 'answer', id: message.id, conversations: cache ? usageBySession(cache, message.from, elsewhere) : [], progress: usageProgress(pass, message.from) })
  }
})
