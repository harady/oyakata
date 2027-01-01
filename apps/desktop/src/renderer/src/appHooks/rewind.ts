import type { RefObject } from 'react'
import { claudeLeftFiles, forkClaudeChat, forkCodexChat, isOverSsh, newId, createInitialState, vendorCommand, vendorEnv, rewindConversation, type AppState, type Session } from '@oyakata/core'
import { conversationFor } from '../chatConversation'
import { phoneSent, sentCards } from '../sentCards'
import * as terminals from '../terminalPool'
import { isCompacting } from '../compacting'
import { shortPath } from '../chatFormat'
import { t } from '../i18n'
import { someNames } from '../someNames'
import type { RewindRequest } from '../chat'
import { addToChatDraft } from '../chatDraft'
import { firstMessageNotSent, waitingFirstMessage } from '../firstMessages'

export function createRewind(ctx: { stateRef: RefObject<AppState | null>; update: (fn: (s: AppState) => AppState) => void; rewinding: RefObject<Set<string>> }) {
  const { stateRef, update, rewinding } = ctx
  return async (session: Session, req: RewindRequest): Promise<string | null> => {
    // As things are now, not as when the menu opened: a turn begun since is never stopped by a
    // rewind. And one rewind at a time for a session.
    const now = terminals.statusOf(session.id)
    if (now === 'working' || now === 'needs-approval' || now === 'background' || rewinding.current.has(session.id) || waitingFirstMessage(session.id)) return t('Available when the chat is idle')
    const source = stateRef.current?.sessions.find((s) => s.id === session.id)
    if (!source?.chatOnly || source.archived || !source.vendorSessionId || source.vendorSessionId !== session.vendorSessionId) return t('Available when the chat is idle')

    // A process can be running before it has opened the fork. Never send the edit to
    // the old conversation, or send the unrelated draft already in the message box.
    const sendEdit = (id: string) => {
      const into = stateRef.current?.sessions.find((s) => s.id === id)
      // The person's messages already there: one of the same words is not taken for this one.
      const before = into ? conversationFor(into).view.items.filter((i) => i.kind === 'user').map((i) => i.id) : []
      const sentAt = Date.now()
      terminals.sendWhenReady(id, req.text, (sent) => {
        const target = stateRef.current?.sessions.find((s) => s.id === id)
        if (!target) return
        if (!sent) {
          addToChatDraft(id, req.text)
          firstMessageNotSent(id, req.text)
          return
        }
        // Shown as any message sent from the box is, until its conversation has it: an agent that
        // ends before it reads it leaves it said to be not delivered, to be put back in the box.
        // A chat opened while it waited already shows it, as a first message (chat.tsx).
        if (sentCards.get(id)?.some((m) => m.text === req.text && !m.lost)) return
        phoneSent(id, { text: req.text, before, files: 0, ...(target.vendorSessionId ? { conversation: target.vendorSessionId } : {}), ...(!isOverSsh(target.cwd) ? { sentAt } : {}) })
      }, { vendor: session.vendor, attachments: [], source: 'composer' }, () => {
        const target = stateRef.current?.sessions.find((s) => s.id === id)
        return !!target?.chatOnly && !target.archived && !!target.vendorSessionId && target.vendorSessionId !== session.vendorSessionId
      })
    }
    if (req.vendor === 'codex' || req.mode === 'fork') {
      if (req.vendor === 'codex' && isCompacting(session.id)) return t('Available when the chat is idle')
      if (req.vendor === 'claude' && req.after === null) return null
      const id = newId('s')
      const title = t('{title} (fork)', { title: session.title })
      update((s) => {
        const copy = req.vendor === 'codex'
          ? forkCodexChat(s, session.id, title, id, req.beforeTurn)
          : forkClaudeChat(s, session.id, title, id, req.after ?? undefined)
        return copy?.state ?? s
      })
      if (req.resend) sendEdit(id)
      else if (req.text.trim()) addToChatDraft(id, req.text)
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
        if (!(await window.oyakata.stopProcess(session.id, true))) {
          // Not started again, then: it counts as stopped.
          window.oyakata.kill(session.id)
          return t('The session did not stop in time, so its files were not put back. Once it has, restart it from the pane header.')
        }
        const settings = stateRef.current?.settings
        const asked = {
          sessionId: session.id,
          command: vendorCommand(settings, session.vendor),
          cwd: session.cwd,
          env: vendorEnv(settings, session.vendor, session.account),
          conversation,
          messageId: req.messageId,
        }
        let res = await window.oyakata.rewindClaudeFiles(asked)
        if (res.unkept) {
          if (!confirm([
            t('What these files hold now could not be kept, so it cannot be brought back:'),
            res.unkept.length ? someNames(res.unkept.map((path) => shortPath(path, session.cwd)), 10, '\n') : t('Every file that restoring the code will change'),
            t('Restore the code anyway?'),
          ].join('\n\n'))) {
            void terminals.continueInChat(session)
            return null
          }
          res = await window.oyakata.rewindClaudeFiles({ ...asked, unkeptToo: true })
        }
        const left = res.ok && claudeLeftFiles(res.output)
        if (!res.ok || left) {
          void terminals.continueInChat(session)
          return left
            ? t('Claude Code left some files as they are, such as those from before this chat moved to another folder. The conversation was not rewound.')
            : t(res.output || 'The files could not be put back.')
        }
        if (req.mode === 'code') {
          void terminals.continueInChat(session)
          return null
        }
      }
      update((s) => rewindConversation(s, session.id, req.after))
      if (req.resend) {
        await terminals.continueInChat(moved)
        sendEdit(session.id)
      } else {
        if (req.text.trim()) addToChatDraft(session.id, req.text)
        void terminals.continueInChat(moved)
      }
      return null
    } finally {
      rewinding.current.delete(session.id)
    }
  }
}
