import { useEffect, type RefObject } from 'react'
import type { AppState, MobileAct, SessionMailAct, SessionCommandAct } from '@oyakata/core'
import * as terminals from '../terminalPool'

export function usePhoneActs(stateRef: RefObject<AppState | null>) {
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
            if (a.act.kind === 'mail' && a.act.midTurn) void doing.then(report)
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
    // Drawn here or not, it may only now be taking the terminal up (a window just made again).
    if (!terminals.drawsHere(sessionId)) terminals.startHidden(session)
    for (let i = 0; i < 100 && (!terminals.drawsHere(sessionId) || terminals.statusOf(sessionId) === 'not-started'); i++) await wait(100)
    if (!terminals.drawsHere(sessionId)) return false
    if (act.kind === 'escape') {
      terminals.sendEscape(sessionId)
      return true
    }
    if (act.kind === 'keys') return terminals.typeKeys(sessionId, act.steps)
    // A message from another session (`oyakata session send`): only if the agent is at rest now, or
    // (Claude Code at work) into the turn under way, its input box free.
    if (act.kind === 'mail') return terminals.typeMail(sessionId, act.text, session.vendor, act.midTurn === true, act.checkOnly === true)
    // Its /compact, asked from another session (`oyakata session compact`): only if the agent is at rest now.
    if (act.kind === 'command') return terminals.typeAgentCommand(sessionId, act.text, session.vendor)
    return terminals.sendMessage(sessionId, act.text, session.vendor)
  }
}
