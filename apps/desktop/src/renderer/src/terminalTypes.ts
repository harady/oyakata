import type { FitAddon } from '@xterm/addon-fit'
import type { TerminalEarlier } from '../../shared/api'
import type { SearchAddon } from '@xterm/addon-search'
import type { Terminal } from '@xterm/xterm'
import type { ChatAttachment, SessionStatus, VendorId } from '@oyakata/core'
import type { StatusSource } from '../../shared/api'

export interface Drawing {
  term: Terminal
  fit: FitAddon
  host: HTMLDivElement
  /** Reads the screen once its output settles (Claude Code's permission mode). */
  screenTimer: ReturnType<typeof setTimeout> | null
  /** Finds text in the terminal; loaded the first time it is searched. */
  search: SearchAddon | null
  opened: boolean
  awaitingReplay: boolean
  replaying: boolean
  replayCompleted?: true
  /** Being set to the size another window set (see followSize): not told back. */
  following?: boolean
  linesBack: number
  detached?: { window: Window; button: HTMLButtonElement }
  /** A key that may have cleared the idle Claude Code composer, awaiting its next live draw. */
  claudeDraftCancelAt?: number
}

export interface Entry {
  vendor: VendorId
  drawing?: Drawing
  /** The size at which the program printed the output we will replay. */
  released?: { cols: number; rows: number; linesBack: number }
  /** What it printed before the process it runs now, last drawn above it. */
  earlier?: TerminalEarlier
  exit?: { code: number | null; tail: string }
  /** As where its process runs keeps it (see shared/statusTracker.ts), told by the main process. */
  status: SessionStatus
  /** Started, its status not told yet: not to be started again meanwhile (shown while started in turn). */
  starting?: boolean
  statusSource: StatusSource
  /** Counts every status change, so a sender can tell whether anything happened since. */
  changes: number
  /**
   * Claude Code in its stream mode (a chat with no terminal): its terminal here stays empty, and
   * messages and interrupts go to the main process as lines (see claudeStreamSessions.ts).
   */
  stream: boolean
  /** Why its process failed, when it said (a stream-mode session's error output). */
  exitError?: string
  /** A hidden screen was already replayed for held mail in this idle period. */
  mailScreenReplayed?: true
  /**
   * Since when held mail has found no input box on its screen in this idle period, and whether the
   * log has been told what the screen showed instead (see mailNotTypedWhy).
   */
  noInputBoxSince?: number
  noInputBoxTold?: true
  /** The same for held mail that finds words in the input box (see tellDraft). */
  draftSince?: number
  draftTold?: true
  /** A plain example may look exactly like someone's draft. Keep evidence of input until it is sent. */
  claudeDraftEdited?: true
  claudeEnterPending?: true
  /**
   * Characters typed there since the last Enter, as far as the keys tell; null when they do not (a
   * paste, an earlier message brought back), undefined when its agent ran before this page did.
   * Kept while its hidden view is released.
   */
  typedLength?: number | null
  /** The agent has ended and left its shell open in the pane (its terminal printed AGENT_ENDED_MARK). */
  agentEnded?: true
  /** The end of the output before, so a mark split across two pieces is still seen. */
  agentEndedTail?: string
  /** The chat started now was cut short (by what), and is asked to go on. */
  goingOn?: GoOnCause
}

/**
 * What cut a session off in the middle of a turn: the app going away, or the session host restarted
 * from the app. `-background`: its turn was over, and only the work it had left in the background was cut off.
 */
export type GoOnCause = 'app' | 'host' | 'app-background' | 'host-background'

export type StatusListener = (sessionId: string, status: SessionStatus) => void

export interface KnownVendorSession {
  sessionId: string
  vendorSessionId: string
}

/** A message from another session being typed into Claude Code's box at rest, until its Enter has been pressed (see pullMailBack). */
export type MailHold = { paste: string; pasted: boolean; pastedAt: number; entered: boolean; cancelled: boolean }

export interface FirstMessage {
  text: string
  /** The agent, for how attached files are pasted, and the files themselves. */
  vendor: string
  attachments: readonly ChatAttachment[]
  lastOutputAt: number
  since: number
  /** Put in the agent's box for the person to read over, not sent: its agent was started again since it was written. */
  toBox?: boolean
  /** Said in the terminal that it waits for a selector to be answered. */
  toldWaiting?: boolean
  /** When the selector was seen gone, after it was answered. */
  selectorClosedAt?: number
  /** Sent only when its turn has come (a go-on): it holds nothing else back while it waits (see blocksMail). */
  waitsForTurn?: boolean
  /** For a terminal taken up as it ran, its screen drawn again before this began to wait (see drawnAt). */
  takenUp?: boolean
  timer: ReturnType<typeof setInterval>
}
