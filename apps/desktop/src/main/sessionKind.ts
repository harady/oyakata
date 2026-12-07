import { isAcpSession } from './acpSessions'
import { isStreamSession } from './claudeStreamSessions'
import { isCodexServerSession } from './codexAppServerSessions'

/** Which of the chat runners has a session running here: Claude Code's stream, Codex's app server, or an agent over ACP. */
export type ChatKind = 'stream' | 'codex' | 'acp'

/** The chat runner a session runs under here, or null when none does (a terminal session, or one not running). */
export function chatKind(sessionId: string): ChatKind | null {
  if (isAcpSession(sessionId)) return 'acp'
  if (isCodexServerSession(sessionId)) return 'codex'
  if (isStreamSession(sessionId)) return 'stream'
  return null
}
