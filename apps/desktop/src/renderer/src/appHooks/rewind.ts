import type { RefObject } from 'react'
import { forkClaudeChat, forkCodexChat, newId, createInitialState, vendorCommand, vendorEnv, rewindConversation, type AppState, type Session } from '@oyakata/core'
import * as terminals from '../terminalPool'
import { isCompacting } from '../compacting'
import { t } from '../i18n'
import type { RewindRequest } from '../chat'
import { addToChatDraft } from '../chatDraft'

export function createRewind(ctx: { stateRef: RefObject<AppState | null>; update: (fn: (s: AppState) => AppState) => void; rewinding: RefObject<Set<string>> }) {
  const { stateRef, update, rewinding } = ctx
  return async (session: Session, req: RewindRequest): Promise<string | null> => {
    // As things are now, not as when the menu opened: a turn begun since is never stopped by a
    // rewind. And one rewind at a time for a session.
    const now = terminals.statusOf(session.id)
    if (now === 'working' || now === 'needs-approval' || now === 'background' || rewinding.current.has(session.id)) return t('Available when the chat is idle')
      if (req.vendor === 'codex') {
        if (isCompacting(session.id)) return t('Available when the chat is idle')
        const current = stateRef.current
        if (!current || current.sessions.find((s) => s.id === session.id)?.vendorSessionId !== session.vendorSessionId) return null
        const id = newId('s')
        const title = t('{title} (fork)', { title: session.title })
        if (req.text.trim()) addToChatDraft(id, req.text)
        update((s) => forkCodexChat(s, session.id, title, id, req.beforeTurn)?.state ?? s)
        return null
      }
      if (req.mode === 'fork') {
        // A copy of the conversation up to before the message, in a new chat beside this one: this one is not touched.
        if (req.after === null || !session.vendorSessionId) return null
        const current = stateRef.current
        if (!current || current.sessions.find((s) => s.id === session.id)?.vendorSessionId !== session.vendorSessionId) return null
        const id = newId('s')
        if (req.text.trim()) addToChatDraft(id, req.text)
        update((s) => forkClaudeChat(s, session.id, t('{title} (fork)', { title: session.title }), id, req.after ?? undefined)?.state ?? s)
        return null
      }
      const moved = rewindConversation({ ...createInitialState(), sessions: [session] }, session.id, req.after).sessions[0]
      if (!moved || moved === session || !session.vendorSessionId) return null
    const conversation = session.vendorSessionId
    rewinding.current.add(session.id)
    try {
      if (req.mode !== 'conversation') {
        // Its files are put back only once it has really stopped: never under a running agent.
        // Nor is it started again while the old one may still run: Restart, in the pane's header, does.
        if (!(await window.oyakata.stopProcess(session.id))) {
          return t('The session did not stop in time, so its files were not put back. Once it has, restart it from the pane header.')
        }
        const settings = stateRef.current?.settings
        const res = await window.oyakata.rewindClaudeFiles({
          command: vendorCommand(settings, session.vendor),
          cwd: session.cwd,
          env: vendorEnv(settings, session.vendor, session.account),
          conversation,
          messageId: req.messageId,
        })
        if (!res.ok) {
          void terminals.continueInChat(session)
          return res.output || t('The files could not be put back.')
        }
        if (req.mode === 'code') {
          void terminals.continueInChat(session)
          return null
        }
      }
      update((s) => rewindConversation(s, session.id, req.after))
      if (req.text.trim()) addToChatDraft(session.id, req.text)
      void terminals.continueInChat(moved)
      return null
    } finally {
      rewinding.current.delete(session.id)
    }
  }
}
