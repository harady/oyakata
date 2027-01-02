// What the chat view does to a session's terminal, wherever the terminal is drawn: in this window
// (the app's own page, through terminalPool.ts), or on the computer a phone's page is served from
// (the phone asks the app to do it). The page sets it once, as it starts.

import type { ChatAttachment, CodexModelSwitchMenu, KeyStep, MobileQuickCommand, PhoneFeature, Session, SessionStatus } from '@oyakata/core'
import type { CodexSideReply, SideExchange } from '../../shared/api'
import type { PendingAttachment } from './attachments'
import type { WaitingMessages } from './mobile/waitingMessages'

/** What became of keys sent over the network: taken, turned down, not known to the computer either, or nobody can say. */
export type KeysSent = 'sent' | 'not' | 'unsure' | 'unreached'

export interface ChatTerminal {
  /**
   * The terminals are on another computer (a phone's page): no file can be attached from here,
   * nor a terminal shown in place of the chat.
   */
  readonly remote?: true
  /** The phone's page only: whether the app on the computer does this for it (see PHONE_FEATURES). */
  can?(feature: PhoneFeature): boolean
  /** On a phone, the saved lines available in this session's project. */
  quickCommands?(sessionId: string): Promise<MobileQuickCommand[]>
  /** Opens a desktop chat's web link according to the browser preference. */
  openWebLink?(url: string, alternate: boolean, sessionId?: string): void
  /** The phone's page only: makes a photo chosen in the message box ready to send; null when it could not be. */
  addPhoto?(file: File): Promise<PendingAttachment | null>
  /** Sends a message to the agent (once it is ready for one); false when it could not be sent. */
  sendMessage(sessionId: string, text: string, vendor?: string, attachments?: readonly ChatAttachment[]): boolean | Promise<boolean | 'waits'>
  /** Why the last message of a session did not go, where the computer said (a phone's page). */
  whyNotSent?(sessionId: string): string | undefined
  /** The phone's page only: the messages written while its computer is away (see mobile/waitingMessages.ts). `sendMessage` says 'waits' of one it added. */
  readonly waiting?: {
    /** Why this message cannot wait with them, though it would have to: the computer is away, or others wait before it. */
    refuses(sessionId: string, text: string, files: boolean): 'away' | 'behind' | null
    connected(): boolean
    /** The computer's name, once known. */
    computer(): string | undefined
    subscribe(listener: () => void): () => void
    messages: WaitingMessages
    /** Tells of each that went, to show it as sent; the returned function ends that. */
    onWent(sessionId: string, listener: (text: string) => void): () => void
  }
  /** Local desktop only: asks in a side chat, or stops its answer, without routing it to the terminal. `before`: what was said in it so far. */
  askCodexSideQuestion?(session: Session, id: string, question: string, before: SideExchange[]): Promise<CodexSideReply>
  cancelCodexSideQuestion?(sessionId: string, id: string): void
  statusOf(sessionId: string): SessionStatus
  /** Esc: stops the agent's turn. */
  sendEscape(sessionId: string): void | Promise<KeysSent>
  /**
   * Types keys into the terminal (answering a question or a plan); false when it could not. Where the
   * keys go over the network (a phone), what became of them comes later. `id`: the step's own, on a
   * phone whose computer takes each once (see keys-once).
   */
  typeKeys(sessionId: string, steps: readonly KeyStep[], id?: string): boolean | Promise<KeysSent>
  /**
   * The phone's page only: what became of keys sent with `id` `ago` ms ago, which are not taken after this
   * if they had not come; 'unreached' when the computer could not be asked.
   */
  settleKeys?(sessionId: string, id: string, ago: number): Promise<KeysSent>
  /** The lines its screen shows now; none where the screen is not drawn here. */
  screenLines(sessionId: string, count?: number, options?: { currentScreen?: boolean }): string[]
  /** Answers the same model switch picker if it is still on the live screen. */
  chooseCodexModel?(sessionId: string, menu: CodexModelSwitchMenu, number: number): boolean
  /** Changes to the local terminal's screen, if one can be drawn here. */
  onScreenChange?(sessionId: string, listener: () => void): () => void
  /** A permission prompt of the session was answered from the chat. */
  approvalAnswered(sessionId: string): void
  /** Why a session with no terminal (a stream) ended, when it said. */
  exitError(sessionId: string): string | undefined
  /** Whether a chat waits for the user to say its folder may be trusted. */
  needsFolderTrust?(sessionId: string): boolean
  /** On a phone: the folder a session waits for the person to trust, on the computer. */
  waitsForTrustOf?(sessionId: string): string | undefined
  /** The user trusts the chat's folder: it is kept, and the chat starts. */
  trustFolderAndStart?(session: Session): void
  /** The app's own window only: whether a folder was trusted here. */
  folderTrusted?(folder: string): boolean
  /** Adds a folder the user picked (and trusted) to a session, or takes one added to it away again. */
  /** False when the session works in the folder already, and nothing was changed. */
  addFolder?(session: Session, folder: string): boolean
  removeFolder?(session: Session, folder: string): void
}

let current: ChatTerminal | null = null

export function setChatTerminal(terminal: ChatTerminal): void {
  current = terminal
}

export function chatTerminal(): ChatTerminal {
  if (!current) throw new Error('The chat view has no terminal to talk to')
  return current
}

/** Whether something newer than the phone's page itself can be offered: always in the app's own window. */
export function phoneCan(feature: PhoneFeature): boolean {
  return chatTerminal().can?.(feature) ?? true
}

/** A file or web address in a terminal's output (or in a chat), for the menu it opens. */
export interface TerminalLink {
  kind: 'url' | 'file'
  target: string
  sessionId: string
  /** The folder a relative path is read from. */
  cwd?: string
  /** The line (and column) a file's name was followed by, to open an editor there. */
  position?: { line: number; column?: number }
}

/** Asks for a link's menu at a point: { link, x, y } in the event's detail. */
export const LINK_MENU_EVENT = 'oyakata:terminal-link-menu'

/** A terminal's HTML file link was opened with a modifier-click: the link is in the event's detail. */
export const PREVIEW_HTML_LINK_EVENT = 'oyakata:preview-html-link'

/** A command or shortcut asks the given session to open one of its options chips. */
export const OPEN_CHIP_EVENT = 'oyakata:open-chip'
/** Asks for a chat to be copied into a new tab (`/fork`); the detail holds the session's ID. */
export const FORK_CHAT_EVENT = 'oyakata:fork-chat'
