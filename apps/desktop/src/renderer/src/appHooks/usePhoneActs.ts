import { useEffect, type RefObject } from 'react'
import { canHandOffNow, isOverSsh, mobileStartAccount, runsChatOnly, takeOutOfArchive, setClearedBy, setSessionNote, setVendorSessionId, usesCodexAppServer, type AppState, type MobileAct, type Session, type SessionMailAct, type SessionCommandAct } from '@oyakata/core'
import * as terminals from '../terminalPool'
import { conversationFor } from '../chatConversation'
import { phoneSent } from '../sentCards'
import { waitingFirstMessage } from '../firstMessages'
import { startProblem } from '../missingAgent'
import { takeUp } from '../takeUp'
import { chooseLimitWait, handedOff, knowLimit } from '../usageLimit'
import { ANSWER_WAIT_MS } from '../yourTurn'
import { handOffNow } from './handOffNow'
import { draftText, isDraftQueueing } from '../chatDraft'
import { draftFiles } from '../draftAttachments'

export function usePhoneActs(stateRef: RefObject<AppState | null>, put: { archive: RefObject<(sessions: Session[]) => void>; update: (fn: (s: AppState) => AppState) => void }) {
  // What a phone asked this window to do in a session's terminal: send a message, type keys, or
  // stop (Esc), as the chat here does. A session not drawn here is taken up first, unseen.
  useEffect(() => {
    let taking = false
    const take = async () => {
      if (taking) return
      taking = true
      try {
        for (;;) {
          const acts = await window.oyakata.phoneActs()
          if (!acts.length) break
          for (const a of acts) {
            const since = Date.now()
            // A message from another session not typed in: the main process is told why (see typeMail).
            const report = (done: boolean | 'unsure') => {
              const why = done === false && a.act.kind === 'mail' ? (terminals.mailNotTypedWhy(a.sessionId, since) ?? 'drawing') : undefined
              window.oyakata.phoneActDone(a.n, done, why)
            }
            const doing = doPhoneAct(a.sessionId, a.act).catch(() => false as const)
            // One typed into Claude Code's turn under way is done once seen sent, which may take
            // minutes (a screen of its own over its input box): the acts after it go meanwhile.
            // So does one sent once the agent it starts is ready, told whether it went (an item's answer).
            // And one that waits for a hidden terminal to be drawn again.
            if ((a.act.kind === 'mail' && (a.act.midTurn || a.act.unsent)) || (a.act.kind === 'message' && a.act.untilSent)) void doing.then(report)
            else report(await doing)
          }
        }
      } finally {
        taking = false
      }
    }
    void take()
    return window.oyakata.onPhoneActsWaiting(() => void take())
  }, [])
  const doPhoneAct = async (sessionId: string, act: MobileAct | SessionMailAct | SessionCommandAct): Promise<boolean | 'unsure'> => {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
    for (let i = 0; i < 100 && !stateRef.current; i++) await wait(100)
    const session = stateRef.current?.sessions.find((s) => s.id === sessionId)
    if (!session) return false
    if (act.kind === 'message') {
      if (act.start && !waitingFirstMessage(sessionId)) {
        if (await startProblem(stateRef.current?.settings, session.vendor, session.cwd, runsChatOnly(session) ? 'chat' : 'terminal')) return false
        if ((await window.oyakata.missingFolders([session.cwd])).length) return false
        // Taken now and kept until the agent is ready, which may be longer than the phone waits; an
        // item's answer is told whether it went.
        if (act.untilSent) return new Promise<boolean>((sent) => terminals.startToSend(session, act.text, act.attachments ?? [], 'phone', sent))
        terminals.startToSend(session, act.text, act.attachments ?? [], 'phone')
        return true
      }
      // Another message while the agent starts for the one before (its process may run already): after it.
      for (let i = 0; i < 150 && waitingFirstMessage(sessionId); i++) await wait(100)
      if (waitingFirstMessage(sessionId)) return false
    }
    // Put away from a phone's list, or brought back (its Undo): a session is not taken up for it.
    if (act.kind === 'archive') {
      if (session.archived || session.draft) return false
      put.archive.current([session])
      return true
    }
    if (act.kind === 'unarchive') {
      if (!session.archived) return false
      put.update((s) => takeOutOfArchive(s, [sessionId]))
      return true
    }
    // A chat its usage limit stopped: its own agent is asked nothing now, so it is not taken up either.
    if (act.kind === 'limit-wait') {
      knowLimit(sessionId, act.limit)
      return chooseLimitWait(sessionId, act.on)
    }
    if (act.kind === 'hand-off') {
      if (session.archived || !canHandOffNow(session)) return false
      knowLimit(sessionId, act.limit)
      const to = handedOff(sessionId)
      // Pressed again, here or on the phone: one session takes over, not two.
      if (to === 'now') return 'unsure'
      if (to && stateRef.current?.sessions.some((s) => s.id === to && !s.archived)) return true
      const account = stateRef.current && mobileStartAccount(stateRef.current, act.vendor, act.account)
      if (account === null) return false
      const done = await handOffNow(stateRef, put.update, session, act.vendor, account ?? null, true)
      return done === 'not-now' ? 'unsure' : done === 'done'
    }
    if (act.kind === 'cleared') {
      // The note it kept was of the work that was cleared away.
      put.update((s) => setSessionNote(setClearedBy(s, sessionId, { title: act.by, previous: act.previous }), sessionId, ''))
      return true
    }
    // Before its conversation is cleared: words or files waiting unsent in the chat hold it.
    if (act.kind === 'mail' && act.clearing && (draftText(sessionId).trim() || draftFiles(sessionId).files.length || isDraftQueueing(sessionId))) return false
    if (!(await takeUp(session))) return false
    // A Codex chat begun anew for another session's message, as its New conversation does.
    if (act.kind === 'new-conversation') {
      if (!usesCodexAppServer(session)) return false
      // Looked at again here, where it is stopped: a turn or words of the person's may have come since.
      if (!['running', 'waiting', 'quiet'].includes(terminals.statusOf(sessionId)) || terminals.mailNotNow(sessionId, session.vendor)) return false
      if (draftText(sessionId).trim() || draftFiles(sessionId).files.length || isDraftQueueing(sessionId)) return false
      put.update((s) => setVendorSessionId(s, sessionId, null))
      const { vendorSessionId: _left, forkOf: _source, ...fresh } = session
      void terminals.continueInChat(fresh)
      return true
    }
    if (act.kind === 'escape') {
      terminals.sendEscape(sessionId)
      return true
    }
    if (act.kind === 'keys') return terminals.typeKeys(sessionId, act.steps)
    // A message from another session (`oyakata session send`): only if the agent is at rest now, or
    // (Claude Code at work) into the turn under way, its input box free.
    // A terminal's input box is read off its screen: what else holds a message now does not hold the clear.
    if (act.kind === 'mail' && act.clearing) return terminals.mailNotNow(sessionId, session.vendor) !== 'draft'
    if (act.kind === 'mail' && act.unsent) return terminals.nothingUnsent(sessionId, session.vendor)
    if (act.kind === 'mail') return terminals.typeMail(sessionId, act.text, session.vendor, act.midTurn === true, act.checkOnly === true, act.scheduled === true)
    // Its /compact, asked from another session (`oyakata session compact`): only if the agent is at rest now.
    if (act.kind === 'command') return terminals.typeAgentCommand(sessionId, act.text, session.vendor)
    const track = !act.untilSent && terminals.statusOf(sessionId) === 'working' && (session.vendor === 'claude' || session.vendor === 'codex')
    const before = track ? conversationFor(session).view.items.filter((i) => i.kind === 'user').map((i) => i.id) : []
    const conversation = stateRef.current?.sessions.find((s) => s.id === sessionId)?.vendorSessionId
    const sentAt = Date.now()
    const sent = await terminals.sendMessage(sessionId, act.text, session.vendor, act.attachments ?? [], 'phone', act.untilSent ? ANSWER_WAIT_MS : undefined)
    // Only compare timestamps on the same clock.
    if (sent && track) phoneSent(sessionId, { text: act.text, before, ...(conversation ? { conversation } : {}), ...(!isOverSsh(session.cwd) ? { sentAt } : {}), files: act.attachments?.length ?? 0 })
    return sent
  }
}
