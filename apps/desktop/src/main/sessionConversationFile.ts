// Where the file of a session's conversation is, for any of the four agents whose conversations are
// read (`oyakata session read`, the last answer of a report). Claude Code's and Codex's are found
// by the conversation's ID (see chatRead.ts); Grok Build's and Antigravity's as the History tab finds
// them (see historyWorker.ts).

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, normalize } from 'node:path'
import { antigravityListed, isValidVendorSessionId, type HistoryVendor, type Session } from '@oyakata/core'
import { conversationFile } from './chatRead.ts'
import { grokHome } from './vendorHome.ts'

const antigravityHome = () => process.env.OYAKATA_ANTIGRAVITY_HOME || join(homedir(), '.gemini', 'antigravity-cli')

/** The conversation list is read only up to this size, as the History tab reads it. */
const LIST_MAX = 16 * 1024 * 1024

/** Grok Build keeps `<home>/sessions/<folder>/<id>/chat_history.jsonl`. */
function grokFile(id: string): string | null {
  const root = join(grokHome(), 'sessions')
  try {
    for (const folder of readdirSync(root)) {
      const file = join(root, folder, id, 'chat_history.jsonl')
      if (existsSync(file)) return file
    }
  } catch {
    // No Grok Build sessions here.
  }
  return null
}

/**
 * Antigravity keeps a conversation twice, step for step: in transcript.jsonl with the middle of a
 * long reply left out ("<truncated 3376 bytes>"), and whole beside it. The whole one is read, where there is one.
 */
function antigravityTranscript(id: string): string | null {
  const logs = join(antigravityHome(), 'brain', id, '.system_generated', 'logs')
  return ['transcript_full.jsonl', 'transcript.jsonl'].map((name) => join(logs, name)).find((file) => existsSync(file)) ?? null
}

const sameFolder = (a: string, b: string): boolean => normalize(a).replace(/[\\/]+$/, '').toLowerCase() === normalize(b).replace(/[\\/]+$/, '').toLowerCase()

/**
 * Antigravity's CLI continues the latest conversation of the folder it runs in and the app holds no ID of
 * it, so the session's conversation is the folder's latest one the CLI lists, unless an ID is known.
 */
function antigravityFile(session: Session): string | null {
  if (isValidVendorSessionId(session.vendorSessionId)) return antigravityTranscript(session.vendorSessionId!)
  try {
    const path = join(antigravityHome(), 'cache', 'conversation_metadata.json')
    const text = readFileSync(path, 'utf8')
    if (text.length > LIST_MAX) return null
    const latest = antigravityListed(text)
      .filter((l) => sameFolder(l.cwd, session.cwd))
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]
    return latest ? antigravityTranscript(latest.id) : null
  } catch {
    return null
  }
}

/** The file of a session's conversation, and which agent's form it is in; null when none is found. */
export function sessionConversationFile(session: Session): { vendor: HistoryVendor; file: string } | null {
  const vendor = session.vendor
  if (vendor === 'grok') {
    const file = isValidVendorSessionId(session.vendorSessionId) ? grokFile(session.vendorSessionId!) : null
    return file ? { vendor, file } : null
  }
  if (vendor === 'antigravity') {
    const file = antigravityFile(session)
    return file ? { vendor, file } : null
  }
  const asClaudeOrCodex = vendor === 'codex' ? 'codex' : 'claude'
  const file = conversationFile(asClaudeOrCodex, session.vendorSessionId ?? '')
  return file ? { vendor: asClaudeOrCodex, file } : null
}
