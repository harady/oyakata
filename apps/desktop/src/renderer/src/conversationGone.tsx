// What a pane says when its agent ended because it has no record of the conversation: starting it
// again would only fail the same way, so a new conversation is offered there.

import { useEffect, useState } from 'react'
import { isHere, saysNoConversation, vendorById, type Session, type VendorId } from '@oyakata/core'
import { sentences, t } from './i18n'
import * as terminals from './terminalPool'

/**
 * How long after the agent ended its words are read, one wait after another: why a chat ended comes
 * a little after the status, and a terminal taken up again is first drawn again.
 */
const LOOK_AFTER_MS = [0, 200, 500, 1000, 3000]

/**
 * Whether a stopped session's conversation has no record: its agent ended saying so, and there is
 * none in any folder it may be in. An agent says the same of a record it may not read.
 */
export function useConversationGone(stopped: Session | null, command: string): boolean {
  const sessionId = stopped?.id
  const vendor = stopped?.vendor
  const far = !!stopped && !isHere(stopped.cwd)
  const id = stopped?.vendorSessionId ?? stopped?.forkOf
  // Of which session and conversation it was found: another tab shown since has its own answer.
  const key = sessionId + '\n' + id
  const [gone, setGone] = useState<string>()
  useEffect(() => {
    setGone(undefined)
    if (!sessionId || !id || (vendor !== 'claude' && vendor !== 'codex')) return
    let over = false
    const look = async () => {
      for (const wait of LOOK_AFTER_MS) {
        await new Promise((resolve) => setTimeout(resolve, wait))
        if (over) return
        if (!saysNoConversation(vendor, terminals.exitError(sessionId) ?? terminals.screenLines(sessionId).join('\n'), id)) continue
        // On another machine, its agent is the one to tell: the folders here say nothing of it.
        const none = far || await window.oyakata.conversationGone(vendor, id, command).catch(() => false)
        if (!over && none) setGone(key)
        return
      }
    }
    void look()
    return () => {
      over = true
    }
  }, [sessionId, vendor, id, far, command, key])
  return gone === key
}

/** That the agent has no record of a conversation, and why that may be. */
export function noRecordWords(vendor: VendorId): string {
  return sentences(t('{agent} found no record of this conversation.', { agent: vendorById(vendor).label }), vendor === 'claude' && t('It deletes old conversations after 30 days by default.'))
}

export function ConversationGoneBar(props: { session: Session; onStartFresh: () => void }) {
  return (
    <div className="sign-in-bar conversation-gone" role="status">
      <span>{noRecordWords(props.session.vendor)}</span>
      <button className="primary" onClick={props.onStartFresh}>
        {t('New conversation')}
      </button>
    </div>
  )
}
