import type { PastConversation } from '@oyakata/core'
import { HISTORY_MAX } from '../shared/api.ts'
import type { PastConversationList } from './history'

/**
 * The conversations read from files and those agents were asked for, newest first, as many as asked
 * for. There are no `more` once the most there can be were asked for: whoever goes on while there are
 * would never stop.
 */
export function historyTogether(files: PastConversationList, asked: readonly PastConversation[], limit: unknown): PastConversationList {
  if (!asked.length) return files
  const all = [...files.conversations, ...asked].sort((a, b) => b.updatedAt - a.updatedAt)
  const n = typeof limit === 'number' && limit > 0 ? limit : all.length
  return { conversations: all.slice(0, n), more: n < HISTORY_MAX && (files.more || all.length > n) }
}
