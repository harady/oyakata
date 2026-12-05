// The app's keyboard shortcuts in one list: the keys each one takes, the words
// that say what it does, and where it works. The app's key handling and its
// shortcut sheet both read this list, so they never disagree.
//
// Keys are matched by the character typed and by the key's place, so a
// shortcut works on a Japanese keyboard as well as a US one, where `\`, `[`
// and `]` sit on different keys and Shift turns them into other characters.

/** What a key event is matched on (a DOM KeyboardEvent has all of these). */
export interface KeyPress {
  key: string
  code: string
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
  /** Typed while an input method (Japanese, say) is composing: never a shortcut. */
  isComposing?: boolean
  /** 229 while an input method has the key. */
  keyCode?: number
  getModifierState?(key: string): boolean
}

/** The physical Yen key typing a Yen sign, without a shortcut or input method. */
export function isTerminalYenKey(e: KeyPress): boolean {
  return e.code === 'IntlYen' && (e.key === '¥' || e.key === '￥') &&
    !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && !e.isComposing && e.keyCode !== 229
}

export type ShortcutId =
  | 'newSession'
  | 'newTerminalTab'
  | 'reopenClosedPage'
  | 'closeTab'
  | 'closeEditorTabs'
  | 'closePane'
  | 'splitRight'
  | 'splitDown'
  | 'evenPanes'
  | 'nextTab'
  | 'previousTab'
  | 'nextSameKindTab'
  | 'previousSameKindTab'
  | 'recentTab'
  | 'terminalPane'
  | 'annotateBrowser'
  | 'removeHoveredWorkbench'
  | 'workbenchSlot'
  | 'conversationBack'
  | 'conversationForward'
  | 'toggleView'
  | 'cycleTranscriptView'
  | 'findInTerminal'
  | 'findFileContents'
  | 'changes'
  | 'sideBar'
  | 'modelMenu'
  | 'effortMenu'
  | 'permissionMenu'
  | 'jump'
  | 'quickOpen'
  | 'copyTreeRelativePath'
  | 'copyChatWorkingDirectory'
  | 'clearUnread'
  | 'pinChat'
  | 'renameChat'
  | 'sideChat'
  | 'agentActivity'
  | 'shortcuts'
  | 'settings'
  | 'zoomIn'
  | 'zoomOut'
  | 'resetZoom'
  | 'fullScreen'
  | 'devTools'

export type ShortcutGroup = 'Sessions and tabs' | 'Panes' | 'Chat' | 'Window'

export interface Shortcut {
  /** Unset for keys the sheet only lists (the chat box handles them itself). */
  id?: ShortcutId
  /** The keys as the sheet shows them. */
  keys: string
  /** What it does, in the app's English words (translated where shown). */
  label: string
  group: ShortcutGroup
}

export const SHORTCUTS: readonly Shortcut[] = [
  { id: 'newSession', keys: 'Ctrl+N', label: 'New session', group: 'Sessions and tabs' },
  { id: 'newTerminalTab', keys: 'Ctrl+T', label: 'Open terminal here', group: 'Sessions and tabs' },
  { keys: 'Ctrl+T', label: 'New browser tab (in the browser)', group: 'Sessions and tabs' },
  { id: 'reopenClosedPage', keys: 'Ctrl+Shift+T', label: 'Reopen the last closed browser page', group: 'Sessions and tabs' },
  { id: 'jump', keys: 'Ctrl+J', label: 'Jump to a session', group: 'Sessions and tabs' },
  { id: 'quickOpen', keys: 'Ctrl+P', label: 'Find a file of the session and open it', group: 'Sessions and tabs' },
  { id: 'closeTab', keys: 'Ctrl+W', label: 'Close tab (the session keeps running)', group: 'Sessions and tabs' },
  { id: 'closeEditorTabs', keys: 'Ctrl+Alt+W', label: 'Close all editor tabs', group: 'Sessions and tabs' },
  { keys: 'Ctrl+Alt+W', label: 'Remove the session from split view (when no editor tabs are open)', group: 'Panes' },
  { id: 'nextTab', keys: 'Ctrl+Shift+]', label: 'Next tab', group: 'Sessions and tabs' },
  { id: 'previousTab', keys: 'Ctrl+Shift+[', label: 'Previous tab', group: 'Sessions and tabs' },
  { id: 'nextSameKindTab', keys: 'Ctrl+Alt+]', label: 'Next tab of the same kind', group: 'Sessions and tabs' },
  { id: 'previousSameKindTab', keys: 'Ctrl+Alt+[', label: 'Previous tab of the same kind', group: 'Sessions and tabs' },
  { keys: 'Ctrl+Shift+Tab', label: 'Previous tab', group: 'Sessions and tabs' },
  { id: 'recentTab', keys: 'Ctrl+Tab', label: 'Back to the tab shown before', group: 'Sessions and tabs' },
  { id: 'conversationBack', keys: 'Ctrl+[', label: 'Back in conversation history', group: 'Sessions and tabs' },
  { id: 'conversationForward', keys: 'Ctrl+]', label: 'Forward in conversation history', group: 'Sessions and tabs' },
  { id: 'splitRight', keys: 'Ctrl+\\', label: 'Split right', group: 'Panes' },
  { id: 'splitDown', keys: 'Ctrl+Shift+\\', label: 'Split down', group: 'Panes' },
  { id: 'closePane', keys: 'Ctrl+Shift+W', label: 'Close pane', group: 'Panes' },
  { id: 'evenPanes', keys: 'Ctrl+Shift+B', label: 'Make the panes the same size', group: 'Panes' },
  { id: 'terminalPane', keys: 'Ctrl+`', label: 'Switch to the terminal or back', group: 'Panes' },
  { keys: 'Ctrl+L / Cmd+L', label: 'Go to line in the editor', group: 'Panes' },
  { keys: 'Alt+K', label: 'Reference selection in chat', group: 'Panes' },
  { keys: 'Ctrl+Shift+C / Shift+Cmd+C', label: 'Copy page URL (browser)', group: 'Panes' },
  { id: 'annotateBrowser', keys: 'Ctrl+Shift+S / Shift+Cmd+S', label: 'Pick a part of the page (browser)', group: 'Panes' },
  { id: 'findInTerminal', keys: 'Ctrl+F', label: 'Find in the pane', group: 'Panes' },
  { id: 'findFileContents', keys: 'Ctrl+Shift+F', label: 'Find text in project files', group: 'Panes' },
  { id: 'sideBar', keys: 'Ctrl+Shift+L', label: 'Show or hide the files, changes and history', group: 'Panes' },
  { id: 'copyTreeRelativePath', keys: 'Ctrl+Alt+Shift+C', label: 'Copy relative path from the file tree', group: 'Panes' },
  { id: 'changes', keys: 'Ctrl+Shift+D', label: 'Show the changes of the session', group: 'Panes' },
  { keys: 'Ctrl+Shift+A', label: 'Add a note on the change shown (with the diff in focus)', group: 'Panes' },
  { keys: 'C', label: 'Add a note on a diff line', group: 'Panes' },
  { keys: 'Ctrl+Enter', label: 'Send the notes to the agent working in the folder (with the changes in focus)', group: 'Panes' },
  { id: 'toggleView', keys: 'Ctrl+Shift+F11', label: 'Show as chat or terminal', group: 'Chat' },
  { id: 'cycleTranscriptView', keys: 'Ctrl+O', label: 'Cycle the conversation view', group: 'Chat' },
  { id: 'copyChatWorkingDirectory', keys: 'Ctrl+Shift+C', label: 'Copy working directory (Codex chat)', group: 'Chat' },
  { id: 'pinChat', keys: 'Ctrl+Alt+P', label: 'Pin or unpin the focused chat', group: 'Chat' },
  { id: 'renameChat', keys: 'Ctrl+Alt+R', label: 'Rename the focused chat', group: 'Chat' },
  { id: 'sideChat', keys: 'Ctrl+;', label: 'Ask a side question (starts /btw in the message box)', group: 'Chat' },
  { id: 'modelMenu', keys: 'Alt+M / Ctrl+Shift+I', label: 'Choose the model', group: 'Chat' },
  { id: 'effortMenu', keys: 'Ctrl+Shift+E', label: 'Choose the effort', group: 'Chat' },
  { id: 'permissionMenu', keys: 'Ctrl+Shift+M', label: 'Choose the permission mode', group: 'Chat' },
  { keys: 'Enter', label: 'Send', group: 'Chat' },
  { keys: 'Shift+Enter', label: 'New line', group: 'Chat' },
  { keys: 'Ctrl+Enter', label: 'Send, and have the agent read it now', group: 'Chat' },
  { keys: 'Ctrl+Shift+Enter', label: 'Have the agent read the queued messages now', group: 'Chat' },
  { keys: 'Esc', label: 'Stop the agent', group: 'Chat' },
  { keys: '/', label: 'Open the list of commands and skills', group: 'Chat' },
  { keys: '@', label: 'Mention a file in the folder', group: 'Chat' },
  { id: 'clearUnread', keys: 'Shift+Esc', label: 'Mark all sessions as read', group: 'Window' },
  { id: 'agentActivity', keys: 'Ctrl+Alt+D', label: 'Agent activity', group: 'Window' },
  { id: 'shortcuts', keys: 'Ctrl+/', label: 'Keyboard shortcuts', group: 'Window' },
  { id: 'settings', keys: 'Ctrl+,', label: 'Settings', group: 'Window' },
  { id: 'workbenchSlot', keys: 'Ctrl+Alt+1–9 / Ctrl+Alt+0', label: 'Switch workbench or create one', group: 'Window' },
  { id: 'removeHoveredWorkbench', keys: 'Ctrl+Shift+Backspace', label: 'Remove the workbench under the pointer', group: 'Window' },
  { id: 'zoomIn', keys: 'Ctrl+=', label: 'Zoom in', group: 'Window' },
  { id: 'zoomOut', keys: 'Ctrl+-', label: 'Zoom out', group: 'Window' },
  { id: 'resetZoom', keys: 'Ctrl+0', label: 'Actual size', group: 'Window' },
  { id: 'fullScreen', keys: 'F11', label: 'Full screen', group: 'Window' },
  { id: 'devTools', keys: 'F12', label: 'Developer tools', group: 'Window' },
]

// By the character typed: a Japanese keyboard types ] and } on the key a US one types \ and | on.
// \ is on the ろ key (Shift gives _) or the ¥ key (which may type ¥; Shift gives |).
const isBackslash = (e: KeyPress) => e.key === '\\' || e.key === '¥'
const isShiftBackslash = (e: KeyPress) => e.key === '|' || (e.key === '_' && e.code === 'IntlRo')
// The character typed decides; the key's place only when it typed none of these (another
// alphabet, or an input method), so a layout that moves letters keeps its own letters.
const ascii = (e: KeyPress) => /^[!-~]$/.test(e.key)
const letter = (e: KeyPress, l: string) => (ascii(e) ? e.key.toLowerCase() === l : e.code === `Key${l.toUpperCase()}`)
const slash = (e: KeyPress) => (ascii(e) ? e.key === '/' : e.code === 'Slash')

/** Shortcuts that act again while their keys are held down; the rest act once per press. */
const REPEATING: ReadonlySet<ShortcutId> = new Set(['nextTab', 'previousTab', 'nextSameKindTab', 'previousSameKindTab', 'zoomIn', 'zoomOut'])

/** Whether holding a shortcut's keys down repeats it (moving between tabs, zooming) or not (closing, splitting). */
export function repeatsWhileHeld(id: ShortcutId): boolean {
  return REPEATING.has(id)
}

/** The shortcut a key press is, or null. */
export function matchShortcut(e: KeyPress): ShortcutId | null {
  if (e.isComposing || e.keyCode === 229) return null
  if (e.shiftKey && !e.altKey && e.ctrlKey !== e.metaKey && letter(e, 's')) return 'annotateBrowser'
  if (e.metaKey) return null
  if (e.ctrlKey && e.altKey && e.shiftKey && letter(e, 'c') && !e.getModifierState?.('AltGraph')) return 'copyTreeRelativePath'
  const ctrl = e.ctrlKey
  const shift = e.shiftKey
  if (e.altKey) {
    if (!ctrl && !shift && letter(e, 'm') && !e.getModifierState?.('AltGraph')) return 'modelMenu'
    if (!ctrl || shift || e.getModifierState?.('AltGraph')) return null
    if (/^[0-9]$/.test(e.key)) return 'workbenchSlot'
    if (e.key === ']') return 'nextSameKindTab'
    if (e.key === '[') return 'previousSameKindTab'
    if (letter(e, 'p')) return 'pinChat'
    if (letter(e, 'r')) return 'renameChat'
    if (letter(e, 'd')) return 'agentActivity'
    return letter(e, 'w') ? 'closeEditorTabs' : null
  }
  if (!ctrl) {
    if (shift && e.key === 'Escape') return 'clearUnread'
    if (e.key === 'F11' && !shift) return 'fullScreen'
    if (e.key === 'F12' && !shift) return 'devTools'
    return null
  }
  if (e.key === 'Tab') return shift ? 'previousTab' : 'recentTab'
  if (shift && e.key === 'Backspace') return 'removeHoveredWorkbench'
  // A Japanese keyboard types the backtick with Shift, a US one without.
  if (e.key === '`') return 'terminalPane'
  if (!shift && e.key === '[') return 'conversationBack'
  if (!shift && e.key === ']') return 'conversationForward'
  if (!shift && isBackslash(e)) return 'splitRight'
  if (shift && isShiftBackslash(e)) return 'splitDown'
  if (shift && e.key === '}') return 'nextTab'
  if (shift && e.key === '{') return 'previousTab'
  if (shift && e.key === 'F11') return 'toggleView'
  if (slash(e)) return shift ? null : 'shortcuts'
  if (letter(e, 'n') && !shift) return 'newSession'
  if (letter(e, 't')) return shift ? 'reopenClosedPage' : 'newTerminalTab'
  if (letter(e, 'f') && !shift) return 'findInTerminal'
  if (letter(e, 'f') && shift) return 'findFileContents'
  if (letter(e, 'w')) return shift ? 'closePane' : 'closeTab'
  if (letter(e, 'j')) return 'jump'
  if (!shift && letter(e, 'p')) return 'quickOpen'
  if (!shift && letter(e, 'o')) return 'cycleTranscriptView'
  if (shift && letter(e, 'i')) return 'modelMenu'
  if (shift && letter(e, 'e')) return 'effortMenu'
  if (shift && letter(e, 'm')) return 'permissionMenu'
  if (shift && letter(e, 'd')) return 'changes'
  if (shift && letter(e, 'c')) return 'copyChatWorkingDirectory'
  if (shift && letter(e, 'l')) return 'sideBar'
  if (shift && letter(e, 'b')) return 'evenPanes'
  if (!shift && e.key === ',') return 'settings'
  if (!shift && e.key === ';') return 'sideChat'
  if (e.key === '=' || e.key === '+') return 'zoomIn'
  if (!shift && e.key === '-') return 'zoomOut'
  if (!shift && e.key === '0') return 'resetZoom'
  return null
}
