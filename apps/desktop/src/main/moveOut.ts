// What a conversation comes back with from another machine, got ready there by the folder worker and
// read by the app a piece at a time (see moveBack.ts). The git part is moveSource.ts's, as for a move
// from here; nothing there is changed for it. What is got ready lies in a temporary folder until the
// app has it, and no longer than the worker runs.

import { createHash } from 'node:crypto'
import { mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isCarriedRecord } from '@oyakata/core'
import { FAR_FILE_MAX_BYTES } from '../shared/api'
import { conversationFile } from './chatRead'
import { handOverBytes, handOverLines, readCodexHandOver } from './codexHandOver'
import { ConversationParts } from './conversationParts'
import { removeFolderSync } from './removeFolder'
import { commitsHere, commitsToSend, holdsCommit, lookAtSource, packSource } from './moveSource'

/** Read at once: it goes as text, in small pieces that let other answers in between. */
export const OUT_PIECE = 3 * 1024 * 1024
const NAMES = { record: 'conversation.jsonl', bundle: 'move.bundle' } as const
export type OutName = keyof typeof NAMES

export interface OutFile {
  bytes: number
  sha256: string
}
export interface Packed {
  record: OutFile
  /** Null: this computer has every commit, and nothing is changed there. */
  bundle: OutFile | null
  changes: string | null
}
export interface PackAsked {
  id: string
  conversation: string
  /** It is Codex's: what comes of it is what Codex here is given (see codexHandOver.ts). */
  codex?: true
  /** The file it was carried there in, when it was (see Session.carried in core). */
  carried?: string
  /** What the person was shown (see MoveSource): something else now is not sent. */
  state: string
  /** Commits that are there and here. */
  known: string[]
}

const ID = /^[a-f0-9-]{8,64}$/
const folders = new Map<string, string>()
process.on('exit', () => {
  for (const folder of folders.values()) {
    try {
      removeFolderSync(folder)
    } catch {
      // Left to the system, as every temporary folder is; the next one is tried all the same.
    }
  }
})

/** The whole conversation: what was said before it was carried there too, which Claude Code there may not have written again. */
function conversationThere(conversation: string, carried: string | undefined): ConversationParts | null {
  const before = isCarriedRecord(carried) ? carried : undefined
  const own = conversationFile('claude', conversation) ?? before
  try {
    return own ? new ConversationParts(own, undefined, before === own ? undefined : before) : null
  } catch {
    return null
  }
}

/** How long the conversation is; null when there is none. */
export function recordBytes(conversation: string, carried?: string): number | null {
  const parts = conversationThere(conversation, carried)
  if (!parts) return null
  try {
    return parts.size
  } finally {
    parts.close()
  }
}

/** What the app asks once it knows what its own repository has: `tips`, commits that are there with all before them; `at`, where its branch of the same name is. */
export interface SendsAsked {
  top: string
  commit: string
  tips: string[]
  at?: string
}
export interface SendsOut {
  /** Of `tips`, those this machine has too. */
  known: string[]
  commits: { count: number; subjects: string[] }
  lfs: boolean
  /** All of `at` is in what comes. */
  holds: boolean
  /** The same one, and the same commits would go. */
  which: string
}

/** The commits that would go, given what is there. */
export async function sendsOut({ top, commit, tips, at }: SendsAsked): Promise<SendsOut> {
  const known = await commitsHere(top, tips)
  const { lfs, which, ...commits } = await commitsToSend({ top, commit }, known)
  return { known, commits, lfs, which, holds: !at || (known.includes(at) && (await holdsCommit({ top, commit }, at))) }
}

async function outFile(path: string): Promise<OutFile> {
  const { size } = await stat(path)
  if (size > FAR_FILE_MAX_BYTES) throw new Error(TOO_LARGE)
  return { bytes: size, sha256: createHash('sha256').update(await readFile(path)).digest('hex') }
}

const TOO_LARGE = 'What is to be sent is larger than 100 MB.'
const NOT_FOUND = 'The conversation was not found there.'

function claudeThere(conversation: string, carried: string | undefined): Buffer {
  const parts = conversationThere(conversation, carried)
  if (!parts) throw new Error(NOT_FOUND)
  try {
    if (parts.size > FAR_FILE_MAX_BYTES) throw new Error(TOO_LARGE)
    return parts.read(0, parts.size)
  } finally {
    parts.close()
  }
}

async function codexThere(conversation: string): Promise<string> {
  const over = await readCodexHandOver(conversation)
  if (!over) throw new Error(NOT_FOUND)
  if (handOverBytes(over) > FAR_FILE_MAX_BYTES) throw new Error(TOO_LARGE)
  return handOverLines(over)
}

/** Gets it all ready. Throws when it cannot be, with nothing left of it. */
export async function packOut(folder: string, { id, conversation, codex, carried, state, known }: PackAsked): Promise<Packed> {
  if (!ID.test(id) || folders.has(id)) throw new Error('Not a move.')
  const look = await lookAtSource(folder)
  if (!look.ok || look.source.state !== state) throw new Error('The folder there changed. Look at it again before moving.')
  const at = await mkdtemp(join(tmpdir(), 'oyakata-move-'))
  folders.set(id, at)
  try {
    await writeFile(join(at, NAMES.record), await (codex ? codexThere(conversation) : claudeThere(conversation, carried)), { mode: 0o600 })
    const { file, changes } = await packSource(look.source, known, id, at)
    const [record, bundle] = await Promise.all([outFile(join(at, NAMES.record)), file ? outFile(file) : null])
    return { record, bundle, changes }
  } catch (err) {
    await forgetOut(id)
    throw err
  }
}

/** A piece of what was got ready, in base64. */
export async function readOut(id: string, name: OutName, at: number): Promise<string> {
  const folder = folders.get(id)
  if (!folder || !Object.hasOwn(NAMES, name) || !Number.isSafeInteger(at) || at < 0) throw new Error('Not something of a move.')
  const file = await open(join(folder, NAMES[name]), 'r')
  try {
    const { bytesRead, buffer } = await file.read(Buffer.alloc(OUT_PIECE), 0, OUT_PIECE, at)
    return buffer.subarray(0, bytesRead).toString('base64')
  } finally {
    await file.close()
  }
}

/** Takes away what was got ready. */
export async function forgetOut(id: string): Promise<void> {
  const folder = folders.get(id)
  if (!folder) return
  folders.delete(id)
  await rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
}
