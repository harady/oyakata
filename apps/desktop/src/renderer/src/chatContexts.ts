// What a chat gives the parts it shows, through React contexts: where it belongs, what it finds,
// the messages Send now brought in, following its latest, reading calls in full and rewinding.
// Each context is made once, here, and imported by the parts that give or use it.
import { createContext, useContext, useEffect } from 'react'
import type { FileToRestore } from '@oyakata/core'
import type { SentEdits } from './chatDraft'
import type { ChatFileOrigin } from './files'

/** Where the conversation and the files it names belong. */
export const ChatLocation = createContext<{ folder: string; origin?: ChatFileOrigin; grokConversation?: string }>({ folder: '' })

/** Whether the agent is not running now (after a restart, say): a call with no result then did not finish, and shows as stopped. */
export const ToolsStopped = createContext(false)
export const ToolProgress = createContext<ReadonlyMap<string, string> | undefined>(undefined)

/** The session whose running commands and subagents can be moved to the background (a Claude chat here); null when none can. */
export const BackgroundTools = createContext<string | null>(null)
/** The session whose running commands show what they have written so far, in their opened row (a local Claude or Codex chat); null when none do. */
export const LiveOutput = createContext<string | null>(null)

/** The user's messages Send now brought into a turn, marked as such. */
export const NO_STEERED_MESSAGES: ReadonlySet<string> = new Set()
export const SentNow = createContext(NO_STEERED_MESSAGES)
export const ChatFindTarget = createContext<string | undefined>(undefined)

/** Brings the conversation back to its latest and follows it again (answering the agent does). */
export const FollowLatest = createContext<() => void>(() => {})
/** Goes back to the conversation just cleared (`/clear`); null when it cannot be, or there is none. */
export const UndoClear = createContext<(() => void) | null>(null)
/** Whose message this conversation was cleared for (`session send --clear`), and what opens the one before it. */
export const ClearedFor = createContext<{ title: string; open: () => void } | null>(null)

/** Reads calls kept short again, for the conversation the chat shows (see readWhole). */
export const ReadWhole = createContext<(toolIds: readonly string[]) => void>(() => {})

/** Once a row is open, reads again in full the calls it shows that were kept short (null: none). */
export function useWholeWhenOpen(open: boolean, toolIds: readonly string[] | null): void {
  const read = useContext(ReadWhole)
  // Compared as text: the list is made anew on each render.
  const ids = toolIds?.join(' ') ?? ''
  useEffect(() => {
    if (open && ids) read(ids.split(' '))
  }, [open, ids, read])
}

/**
 * Taking a chat-only session back to before one of its messages, between turns.
 */
/** Starts a reply to a message the user sent, in the chat's message box. */
export const ReplyTo = createContext<{ sessionId: string; start: (sent: string) => void } | null>(null)

export const Rewind = createContext<{
  vendor: 'claude' | 'codex'
  busy: boolean
  /** Unsaved edits survive rows scrolling out of the rendered window, and the chat leaving the page. */
  edits: SentEdits
  /** Resolves with why it could not, or null once done. */
  go: (req: RewindRequest) => Promise<string | null>
  /** The files putting the code back to before this message changes, asked anew each time. `all`: the agent itself named them. */
  filesToRestore: (messageId: string) => Promise<{ files: FileToRestore[]; all: boolean }>
  /** Calls back when more of the conversation has been read; gives how to stop it. */
  onNews: (heard: () => void) => () => void
} | null>(null)

/**
 * What a rewind puts back, as the agent's own rewind offers it: the files and the conversation,
 * only the conversation, or only the files; `fork`: a new chat from the conversation up to there, the
 * original kept. `after`: where the conversation stood before the
 * message `messageId`; `text`: put back in the box unless the user chose to send an edit.
 */
export type RewindRequest = { text: string; resend?: boolean } & (
  | { vendor: 'claude'; mode: 'both' | 'conversation' | 'code' | 'fork'; after: string | null; messageId: string }
  | { vendor: 'codex'; beforeTurn: string }
)
