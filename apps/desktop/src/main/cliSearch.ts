// `oyakata search`, answered here: past conversations found by what was said in them.

import { CONVERSATION_SEARCH_MAX, conversationSearchText, conversationTitled, HISTORY_VENDORS, pastConversationIn, sessionOfConversation, sessionReadRefusal, withFarConversations, type AppState, type CliReply, type ConversationSearchRequest, type FoundConversation } from '@oyakata/core'
import { BODY_SEARCH_SECONDS } from '../shared/api'
import { keptConversations } from './acpHistory'
import { findPastConversations } from './history'
import { listRepositoryCheckouts } from './worktrees'

/** The most conversations of this computer looked at, the newest: the head and the tail of each is read to know its folder. */
const NEWEST = 4000

export async function conversationSearchCommand(state: AppState | null, callerId: string, request: ConversationSearchRequest, home: string | undefined): Promise<CliReply> {
  if (!state) return { ok: false, message: 'oyakata: the app is still loading' }
  if (!home) return { ok: false, message: 'oyakata: the folder of this session is not known' }
  // This session's project: its folder, and its repository's with every worktree of it.
  const repository = request.all ? null : await listRepositoryCheckouts(home).catch(() => null)
  const folders = request.all ? null : [home, ...(repository ? [repository.root, ...repository.worktrees.map((w) => w.path)] : [])]
  const vendors = request.agent ? [request.agent] : [...HISTORY_VENDORS]
  // Its own conversation always has the words: this very command is in it.
  const caller = state.sessions.find((s) => s.id === callerId)
  const own = caller?.vendorSessionId ? { vendor: caller.vendor, id: caller.vendorSessionId } : null
  const result = await findPastConversations({ word: request.words, vendors, folders, own, newest: NEWEST, max: request.limit })
  // Those an agent only listed, and those on other machines, have no file here: their titles are all there is to look in.
  const far = withFarConversations([], state.farConversations).filter((c) => vendors.includes(c.vendor))
  const listed = [...keptConversations(vendors), ...far].filter((c) => pastConversationIn(c, folders) && !(own?.vendor === c.vendor && own.id === c.id))
  const found = [...(result?.found ?? []), ...listed.filter((c) => conversationTitled(c, request.words)).map((conversation) => ({ conversation }))]
    .sort((a, b) => b.conversation.updatedAt - a.conversation.updatedAt)
  const rows = found.slice(0, Math.min(request.limit, CONVERSATION_SEARCH_MAX)).map((f): FoundConversation => {
    const session = sessionOfConversation(state, f.conversation.vendor, f.conversation.id)
    return session ? { ...f, session: { id: session.id, name: session.title, readable: !session.archived && sessionReadRefusal(session) === null } } : f
  })
  const message = conversationSearchText(rows, {
    ...(result ? {} : { failed: true }),
    ...(result?.stopped === 'time' ? { seconds: BODY_SEARCH_SECONDS } : {}),
    ...(result?.stopped === 'matches' || found.length > rows.length ? { more: true } : {}),
    ...(result?.older ? { newest: NEWEST } : {}),
    ...(listed.length ? { titlesOnly: listed.length } : {}),
  }, request)
  return { ok: result !== null || rows.length > 0, message }
}
