// A Codex chat that ran on over an update of the app, started as the version before starts Codex: it
// is started again before its next message, in the same conversation (see codexStartAgainFirst in
// main/codexAppServerSessions.ts, which says when it may be).

import type { WhileOpening } from '../../shared/api'

/** Starts a session again in the permission it runs in, resolving once its new process runs or did not start. */
let startAgain: (sessionId: string, permission: string) => Promise<void> = async () => {}
export function setStartAgain(to: typeof startAgain): void {
  startAgain = to
}

/** Chats asked about or started again now: a message sent meanwhile goes after that. */
const under = new Map<string, Promise<boolean>>()

/** Starts the chat again if it is to be; resolves to whether it was. */
export function codexStartedAgain(sessionId: string): Promise<boolean> {
  const now = under.get(sessionId)
  if (now) return now
  const again = (async () => {
    const permission = await window.oyakata.codexStartAgainFirst(sessionId)
    if (permission === null) return false
    await startAgain(sessionId, permission)
    return true
  })().catch(() => false).finally(() => under.delete(sessionId))
  under.set(sessionId, again)
  return again
}

/** Sends a message to a Codex chat, started again first if it is to be. */
export async function sendToCodex(sessionId: string, whileOpening: WhileOpening | undefined, send: (whileOpening?: WhileOpening) => Promise<boolean>): Promise<boolean> {
  const from = Date.now()
  await codexStartedAgain(sessionId)
  return send(typeof whileOpening === 'number' ? Math.max(0, whileOpening - (Date.now() - from)) : whileOpening)
}
