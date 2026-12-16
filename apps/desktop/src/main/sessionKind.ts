import { isAcpSession } from './acpSessions'
import { isStreamSession } from './claudeStreamSessions'
import { isCodexServerSession } from './codexAppServerSessions'
import type { StatusSource } from '../shared/api'

/** Which of the chat runners has a session running here: Claude Code's stream, Codex's app server, or an agent over ACP. */
export type ChatKind = 'stream' | 'codex' | 'acp'

/**
 * Whether a person's prompts to a session are told to the app as they come: by its hooks, or as what is
 * sent to a chat. Not in a terminal whose hooks are off or could not be set up (its status is a guess).
 */
export const promptsTold = (sessionId: string, source: StatusSource | undefined): boolean => source === 'hooks' || chatKind(sessionId) !== null

/** The chat runner a session runs under here, or null when none does (a terminal session, or one not running). */
export function chatKind(sessionId: string): ChatKind | null {
  if (isAcpSession(sessionId)) return 'acp'
  if (isCodexServerSession(sessionId)) return 'codex'
  if (isStreamSession(sessionId)) return 'stream'
  return null
}
