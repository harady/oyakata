// Secrets an agent asks the person for (see core/secretRequest.ts). The request is held while a card
// in the session's chat is shown; the value goes from the card straight here, into a file only the
// person can read, and the agent is told the file's path. The value is not in any reply, any record
// of the conversation, any count or log, and it is not sent to the phone page.

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SECRET_KEEP_MS, SECRET_VALUE_MAX, SECRET_WAIT_MS, secretReply, type CliReply, type SecretCommand, type SecretRequest } from '@oyakata/core'

interface Pending {
  request: SecretRequest
  finish: (reply: CliReply) => void
  timer: ReturnType<typeof setTimeout>
}

const pending = new Map<string, Pending>()
let folder: (() => string) | null = null
let notify: { request: (r: SecretRequest) => void; cleared: (id: string, sessionId: string) => void } | null = null

/** Where the files go, and who is told of a card to show or to take down. */
export function setupSecrets(where: () => string, handlers: NonNullable<typeof notify>): void {
  folder = where
  notify = handlers
}

const safe = (sessionId: string): string => sessionId.replace(/[^\w-]/g, '_')

/** A session's own folder; only the person can open it. */
function sessionFolder(sessionId: string): string {
  const dir = join(folder!(), safe(sessionId))
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

export function pendingSecrets(): SecretRequest[] {
  return [...pending.values()].map((p) => p.request)
}

/** The request a session's agent made, held until the person answers, declines, or the time is up. */
export function holdSecret(sessionId: string, command: SecretCommand): Promise<CliReply> {
  if (!folder || !notify) return Promise.resolve({ ok: false, message: 'oyakata: secrets are not available' })
  for (const p of pending.values()) {
    if (p.request.sessionId === sessionId) return Promise.resolve({ ok: false, message: 'A request for a secret is already open in this session: wait for the answer to it first.' })
  }
  const id = randomBytes(8).toString('hex')
  const request: SecretRequest = { id, sessionId, label: command.label, ...(command.reason ? { reason: command.reason } : {}), ...(command.url ? { url: command.url } : {}), expiresAt: Date.now() + SECRET_WAIT_MS }
  return new Promise((resolve) => {
    const finish = (reply: CliReply) => {
      const p = pending.get(id)
      if (!p) return
      clearTimeout(p.timer)
      pending.delete(id)
      notify?.cleared(id, sessionId)
      resolve(reply)
    }
    const timer = setTimeout(() => finish(secretReply('timed_out')), SECRET_WAIT_MS)
    pending.set(id, { request, finish, timer })
    notify!.request(request)
  })
}

/**
 * The person's answer: the value to keep, or null to decline. Only text that was asked for can be
 * answered, once. Returns whether the answer was taken.
 */
export function answerSecret(id: unknown, value: unknown): boolean {
  const p = typeof id === 'string' ? pending.get(id) : undefined
  if (!p) return false
  if (value === null) {
    p.finish(secretReply('declined'))
    return true
  }
  if (typeof value !== 'string' || !value || value.length > SECRET_VALUE_MAX) return false
  try {
    const path = join(sessionFolder(p.request.sessionId), randomBytes(16).toString('hex'))
    // wx: never over a file that is there. 0600: only the person (on Windows, the user's own folder).
    writeFileSync(path, value, { flag: 'wx', mode: 0o600 })
    p.finish(secretReply({ saved: path }))
    return true
  } catch {
    p.finish({ ok: false, message: 'The value could not be saved. Say what is blocked and go on without it.' })
    return false
  }
}

/** A session ended or its window went: its open card is taken down, and the files it was given go. */
export function releaseSecrets(sessionId: string): void {
  for (const p of [...pending.values()]) if (p.request.sessionId === sessionId) p.finish(secretReply('cancelled'))
  if (folder) rmSync(join(folder(), safe(sessionId)), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
}

/** Takes away the files older than a day, and the folders of sessions that are no longer there. */
export function sweepSecrets(isSession: (folderName: string) => boolean, now = Date.now()): void {
  if (!folder || !existsSync(folder())) return
  for (const name of readdirSync(folder())) {
    const dir = join(folder(), name)
    try {
      if (!isSession(name)) {
        rmSync(dir, { recursive: true, force: true })
        continue
      }
      for (const file of readdirSync(dir)) {
        if (now - statSync(join(dir, file)).mtimeMs > SECRET_KEEP_MS) rmSync(join(dir, file), { force: true })
      }
    } catch {
      // Left for the next sweep.
    }
  }
}

/** What the session's folder is called, to tell whether the session is still there. */
export const secretFolderName = safe
