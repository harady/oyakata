// Secrets an agent asks the person for (see core/secretRequest.ts). The request is held while a card
// in the session's chat is shown; the value goes from the card straight here, into a file only the
// person can read, and the agent is told the file's path. The value is not in any reply, any record
// of the conversation, any count or log, and it is not sent to the phone page.

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SECRET_GONE_MS, SECRET_KEEP_MS, SECRET_POLL_MS, SECRET_VALUE_MAX, SECRET_WAIT_MS, secretLaterReply, secretReply, type CliReply, type SecretCommand, type SecretRequest } from '@oyakata/core'
import { removeFolderSync } from './removeFolder.ts'

interface Pending {
  request: SecretRequest
  /** Where the value goes, if it is given. */
  path: string
  finish: (reply: CliReply) => void
  timer: ReturnType<typeof setTimeout>
  /** How the card ended, kept until the command that asked takes it. */
  done?: CliReply
  /** The call of that command now waiting; none between two of its calls. */
  waiter?: (reply: CliReply) => void
  /** Runs while a call waits (to answer that the card is still open), and between calls (to give up). */
  call?: ReturnType<typeof setTimeout>
  /** No call will come again: the card's end has nobody to tell. */
  left?: boolean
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
  return [...pending.values()].filter((p) => !p.done).map((p) => p.request)
}

/** Out of reach of any later call. */
function forget(p: Pending): void {
  clearTimeout(p.call)
  pending.delete(p.request.id)
}

/** The next call of a command that asks again: answered by the card, or that it is still open. */
function nextCall(p: Pending): Promise<CliReply> {
  clearTimeout(p.call)
  // Of two calls at once, the later one has the answer.
  p.waiter?.({ ok: false, message: 'oyakata: asked again elsewhere' })
  if (p.done) {
    forget(p)
    return Promise.resolve(p.done)
  }
  return new Promise((resolve) => {
    p.waiter = resolve
    p.call = setTimeout(() => {
      p.waiter = undefined
      p.call = setTimeout(() => {
        p.finish(secretReply('cancelled'))
        forget(p)
      }, SECRET_GONE_MS)
      resolve({ ok: false, message: 'Still waiting for the person.', pending: p.request.id })
    }, SECRET_POLL_MS)
  })
}

/**
 * The request a session's agent made, held until the person answers, declines, or the time is up.
 * `polls`: the command asks again when told the card is still open. One of an earlier version does
 * not, and is told where the value will be before the session host gives it up.
 */
export function holdSecret(sessionId: string, command: SecretCommand, polls = false): Promise<CliReply> {
  if (!folder || !notify) return Promise.resolve({ ok: false, message: 'oyakata: secrets are not available' })
  if (command.kind === 'secret-wait') {
    const p = pending.get(command.id)
    // Only the session that asked: another one's request is as good as none.
    return p && p.request.sessionId === sessionId ? nextCall(p) : Promise.resolve(secretReply('cancelled'))
  }
  for (const p of pending.values()) {
    if (!p.done && p.request.sessionId === sessionId) return Promise.resolve({ ok: false, message: 'A request for a secret is already open in this session: wait for the answer to it first.' })
  }
  const id = randomBytes(8).toString('hex')
  const request: SecretRequest = { id, sessionId, label: command.label, ...(command.reason ? { reason: command.reason } : {}), ...(command.url ? { url: command.url } : {}), expiresAt: Date.now() + SECRET_WAIT_MS }
  const finish = (reply: CliReply) => {
    const p = pending.get(id)
    if (!p || p.done) return
    clearTimeout(p.timer)
    p.done = reply
    notify?.cleared(id, sessionId)
    // With no call waiting, it is kept for the next one, which is given up if it does not come.
    if (!p.waiter) {
      if (p.left) forget(p)
      return
    }
    forget(p)
    p.waiter(reply)
  }
  const timer = setTimeout(() => finish(secretReply('timed_out')), SECRET_WAIT_MS)
  const p: Pending = { request, path: join(folder(), safe(sessionId), randomBytes(16).toString('hex')), finish, timer }
  pending.set(id, p)
  notify.request(request)
  if (polls) return nextCall(p)
  return new Promise((resolve) => {
    p.waiter = resolve
    p.call = setTimeout(() => {
      // The card stays.
      p.waiter = undefined
      p.left = true
      resolve(secretLaterReply(p.path))
    }, SECRET_POLL_MS)
  })
}

/**
 * The person's answer: the value to keep, or null to decline. Only text that was asked for can be
 * answered, once. Returns whether the answer was taken.
 */
export function answerSecret(id: unknown, value: unknown): boolean {
  const p = typeof id === 'string' ? pending.get(id) : undefined
  if (!p || p.done) return false
  if (value === null) {
    p.finish(secretReply('declined'))
    return true
  }
  if (typeof value !== 'string' || !value || value.length > SECRET_VALUE_MAX) return false
  try {
    sessionFolder(p.request.sessionId)
    const path = p.path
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
  for (const p of [...pending.values()]) {
    if (p.request.sessionId !== sessionId) continue
    p.finish(secretReply('cancelled'))
    // Nothing of it is left for a later call, not even that a value was saved: its file goes too.
    forget(p)
  }
  if (folder) removeFolderSync(join(folder(), safe(sessionId)), 3)
}

/** Takes away the files older than a day, and the folders of sessions that are no longer there. */
export function sweepSecrets(isSession: (folderName: string) => boolean, now = Date.now()): void {
  if (!folder || !existsSync(folder())) return
  for (const name of readdirSync(folder())) {
    const dir = join(folder(), name)
    try {
      if (!isSession(name)) {
        removeFolderSync(dir)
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
