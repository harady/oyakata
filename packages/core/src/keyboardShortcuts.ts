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

/**
 * Shift+Enter on its own, outside an input method. A terminal sends it as a plain Enter, which would
 * send the message an agent's prompt holds; the agents take Alt+Enter as a new line.
 */
export function isTerminalShiftEnter(e: KeyPress): boolean {
  return e.key === 'Enter' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing && e.keyCode !== 229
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
  | 'sideQuestion'
  | 'quickOpen'
  | 'copyTreeRelativePath'
  | 'copyChatWorkingDirectory'
  | 'clearUnread'
  | 'pinChat'
  | 'renameChat'
  | 'shortcuts'
  | 'settings'
  | 'zoomIn'
  | 'zoomOut'
  | 'resetZoom'
  | 'fullScreen'
  | 'devTools'
  | 'goToLine'
  | 'referenceSelection'
  | 'copyPageUrl'
  | 'paneLeft'
  | 'paneRight'
  | 'paneUp'
  | 'paneDown'
  | 'nextArea'
  | 'previousArea'

export type ShortcutGroup = 'Sessions and tabs' | 'Panes' | 'Chat' | 'Window'

export interface Shortcut {
  /** Unset for keys the sheet only lists (the chat box handles them itself). */
  id?: ShortcutId
  /** Handled where the key is pressed (the editor, a page), not by the window: matchShortcut does not match its first keys. */
  local?: true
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
  { id: 'reopenClosedPage', keys: 'Ctrl+Shift+T', label: 'Reopen the last closed tab', group: 'Sessions and tabs' },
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
  { id: 'paneLeft', keys: 'Ctrl+Alt+ArrowLeft', label: 'Go to the pane on the left', group: 'Panes' },
  { id: 'paneRight', keys: 'Ctrl+Alt+ArrowRight', label: 'Go to the pane on the right', group: 'Panes' },
  { id: 'paneUp', keys: 'Ctrl+Alt+ArrowUp', label: 'Go to the pane above', group: 'Panes' },
  { id: 'paneDown', keys: 'Ctrl+Alt+ArrowDown', label: 'Go to the pane below', group: 'Panes' },
  { id: 'terminalPane', keys: 'Ctrl+`', label: 'Switch to the terminal or back', group: 'Panes' },
  { id: 'goToLine', local: true, keys: 'Ctrl+L', label: 'Go to line in the editor', group: 'Panes' },
  { keys: 'Ctrl+H', label: 'Find and replace in the editor', group: 'Panes' },
  { keys: 'Ctrl+/', label: 'Toggle line comments in the editor', group: 'Panes' },
  { id: 'referenceSelection', local: true, keys: 'Alt+K', label: 'Reference selection in chat', group: 'Panes' },
  { id: 'copyPageUrl', local: true, keys: 'Ctrl+Shift+C', label: 'Copy page URL (browser)', group: 'Panes' },
  { id: 'annotateBrowser', keys: 'Ctrl+Shift+S', label: 'Pick a part of the page (browser)', group: 'Panes' },
  { id: 'findInTerminal', keys: 'Ctrl+F', label: 'Find in the pane', group: 'Panes' },
  { id: 'findFileContents', keys: 'Ctrl+Shift+F', label: 'Find text in project files', group: 'Panes' },
  { id: 'sideBar', keys: 'Ctrl+Shift+L', label: 'Show or hide the files, changes and history', group: 'Panes' },
  { id: 'copyTreeRelativePath', keys: 'Ctrl+Alt+Shift+C', label: 'Copy relative path from the file tree', group: 'Panes' },
  { id: 'changes', keys: 'Ctrl+Shift+D', label: 'Show the changes of the session', group: 'Panes' },
  { keys: 'Ctrl+Shift+A', label: 'Add a note on the change shown (with the diff in focus)', group: 'Panes' },
  { keys: 'C', label: 'Add a note on a diff line', group: 'Panes' },
  { keys: 'Ctrl+Enter', label: 'Send the notes to the agent working in the folder (with the changes in focus)', group: 'Panes' },
  { id: 'toggleView', keys: 'Ctrl+Shift+F11', label: 'Show as chat or terminal', group: 'Chat' },
  { id: 'sideQuestion', keys: 'Ctrl+;', label: 'Open side chat', group: 'Chat' },
  { id: 'cycleTranscriptView', keys: 'Ctrl+O', label: 'Cycle the conversation view', group: 'Chat' },
  { id: 'copyChatWorkingDirectory', keys: 'Ctrl+Shift+C', label: 'Copy working folder (Codex chat)', group: 'Chat' },
  { id: 'pinChat', keys: 'Ctrl+Alt+P', label: 'Pin or unpin the focused chat', group: 'Chat' },
  { id: 'renameChat', keys: 'Ctrl+Alt+R', label: 'Rename the focused chat', group: 'Chat' },
  { id: 'modelMenu', keys: 'Alt+M / Ctrl+Shift+I', label: 'Choose the model', group: 'Chat' },
  { id: 'effortMenu', keys: 'Ctrl+Shift+E', label: 'Choose the effort', group: 'Chat' },
  { id: 'permissionMenu', keys: 'Ctrl+Shift+M', label: 'Choose the permission mode', group: 'Chat' },
  { keys: 'Enter', label: 'Send', group: 'Chat' },
  { keys: 'Enter', label: 'Answer Yes to a permission card (in an empty box)', group: 'Chat' },
  { keys: 'Shift+Enter', label: 'New line', group: 'Chat' },
  { keys: 'Ctrl+Enter', label: 'Use the other send action while working (queue, steer, or interrupt and send)', group: 'Chat' },
  { keys: 'Ctrl+Shift+Enter', label: 'Send the queued messages now while the agent works, or interrupt and send if it takes one turn at a time', group: 'Chat' },
  { keys: 'Up', label: 'Take back a queued message, or bring back the previous prompt', group: 'Chat' },
  { keys: 'Esc', label: 'Stop the agent', group: 'Chat' },
  { keys: '/', label: 'Open the list of commands and skills', group: 'Chat' },
  { keys: '@', label: 'Mention a file in the folder', group: 'Chat' },
  { keys: '1–9', label: 'Pick the option with that number in a question card (not while typing in a box)', group: 'Chat' },
  { id: 'clearUnread', keys: 'Shift+Esc', label: 'Mark all sessions as read', group: 'Window' },
  { id: 'shortcuts', keys: 'Ctrl+/', label: 'Keyboard shortcuts', group: 'Window' },
  { id: 'settings', keys: 'Ctrl+,', label: 'Settings', group: 'Window' },
  { id: 'workbenchSlot', keys: 'Ctrl+Alt+1–9 / Ctrl+Alt+0', label: 'Switch workbench or create one', group: 'Window' },
  { id: 'removeHoveredWorkbench', keys: 'Ctrl+Shift+Backspace', label: 'Remove the workbench under the pointer', group: 'Window' },
  { id: 'zoomIn', keys: 'Ctrl+=', label: 'Zoom in', group: 'Window' },
  { id: 'zoomOut', keys: 'Ctrl+-', label: 'Zoom out', group: 'Window' },
  { id: 'resetZoom', keys: 'Ctrl+0', label: 'Actual size', group: 'Window' },
  { id: 'nextArea', keys: 'F6', label: 'Next area: sidebar, conversation, message box, side panel', group: 'Window' },
  { id: 'previousArea', keys: 'Shift+F6', label: 'Previous area', group: 'Window' },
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

/** The way to the pane beside, by the arrow held with Ctrl+Alt. */
const PANE_KEYS: Partial<Record<string, ShortcutId>> = { ArrowLeft: 'paneLeft', ArrowRight: 'paneRight', ArrowUp: 'paneUp', ArrowDown: 'paneDown' }

/** Shortcuts that act again while their keys are held down; the rest act once per press. */
const REPEATING: ReadonlySet<ShortcutId> = new Set(['nextTab', 'previousTab', 'nextSameKindTab', 'previousSameKindTab', 'zoomIn', 'zoomOut'])

/** Whether holding a shortcut's keys down repeats it (moving between tabs, zooming) or not (closing, splitting). */
export function repeatsWhileHeld(id: ShortcutId): boolean {
  return REPEATING.has(id)
}

/** Whether this runs on a Mac, where Cmd takes the place Ctrl has elsewhere. */
export function isMac(): boolean {
  const nav = (globalThis as { navigator?: { platform?: string } }).navigator
  return /^Mac/i.test(nav?.platform ?? '')
}

/** The keys whose Ctrl is Control on a Mac too: with Command they are the system's. */
const STAYS_ON_CONTROL: ReadonlySet<string> = new Set(['Tab', '`'])

/**
 * On a Mac a shortcut's Ctrl is the Command key, and the Control key itself is left to the
 * terminal and the text box (Ctrl+A, Ctrl+E and so on). Reads a Cmd press as the Ctrl one the list
 * is written in, and a plain Ctrl press as none. Elsewhere the press stays as it is.
 */
function forPlatform(e: KeyPress, mac: boolean): KeyPress | null {
  if (!mac || (!e.ctrlKey && !e.metaKey)) return e
  // Moving between tabs stays on Control+Tab, as in Mac browsers: Cmd+Tab belongs to the system.
  // So does switching to the terminal, as in Mac editors: Cmd+` moves between an app's windows.
  if (STAYS_ON_CONTROL.has(e.key)) return e.ctrlKey && !e.metaKey ? e : null
  // Shift+Cmd+S and Shift+Ctrl+S are both the page picker, on any platform.
  if (e.shiftKey && !e.altKey && e.ctrlKey !== e.metaKey && ascii(e) && e.key.toLowerCase() === 's') return e
  if (e.ctrlKey || !e.metaKey) return null
  return {
    key: e.key,
    code: e.code,
    ctrlKey: true,
    shiftKey: e.shiftKey,
    altKey: e.altKey,
    metaKey: false,
    isComposing: e.isComposing,
    keyCode: e.keyCode,
    getModifierState: e.getModifierState?.bind(e),
  }
}

/**
 * Whether the key that stands for the list's Ctrl is held, and not the other one: Command on a
 * Mac, Ctrl elsewhere. For the keys a box handles itself (Ctrl+Enter to send, say).
 */
export function commandKey(e: Pick<KeyPress, 'ctrlKey' | 'metaKey'>, mac: boolean = isMac()): boolean {
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
}

const MODIFIER_ORDER = ['Cmd', 'Ctrl', 'Alt', 'Shift']

/** One combination's modifiers in one order, so `Shift+Cmd+C` and `Cmd+Shift+C` read the same. */
function orderedCombo(combo: string): string {
  const parts = combo.split('+')
  const key = parts.pop() ?? ''
  if (!parts.every((p) => MODIFIER_ORDER.includes(p))) return combo
  return [...MODIFIER_ORDER.filter((m) => parts.includes(m)), key].join('+')
}

/** The arrow keys as they are printed on a keyboard. */
const ARROWS: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' }

/** The modifiers' signs on a Mac, in the order its menus write them. */
const MAC_SIGNS = [['Ctrl', '⌃'], ['Alt', '⌥'], ['Shift', '⇧'], ['Cmd', '⌘']] as const

/** Each combination in a text, its modifiers as a Mac's menus write them: `Cmd+Shift+L` is `⇧⌘L`. */
function withMacSigns(text: string): string {
  return text.replace(/\b(?:(?:Ctrl|Cmd|Alt|Shift)\+)+(click|クリック)?/g, (combo, click?: string) => {
    const held = combo.split('+')
    const signs = MAC_SIGNS.filter(([name]) => held.includes(name)).map(([, sign]) => sign).join('')
    return click ? `${signs}+${click}` : signs
  })
}

/**
 * Keys as written in the list (or a text that names them), as this computer's keyboard names
 * them: on a Mac, the signs its menus use, with Command for Ctrl, except Control+Tab and
 * Control+`, which stay. A list of choices (`Ctrl+L / Cmd+L`) loses the ones that then read the same.
 */
export function keysForPlatform(written: string, mac: boolean = isMac()): string {
  const text = written.replace(/\bArrow(?:Left|Right|Up|Down)\b/g, (key) => ARROWS[key]!)
  if (!mac) return text
  const named = text.replace(/\bCtrl\+(?!(Alt\+)?(Shift\+)?(Tab\b|`))/g, 'Cmd+')
  if (!named.includes(' / ')) return withMacSigns(named)
  const seen = new Set<string>()
  return named.split(' / ').filter((one) => {
    const key = orderedCombo(one)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).map(withMacSigns).join(' / ')
}

/**
 * The keys a press is, as the list writes them (`Ctrl+Shift+K`): on a Mac, Command is the list's
 * Ctrl, and Control (which the terminal keeps) counts for nothing but Control+Tab
 * and Control+`.
 */
export function pressedKeys(e: Pick<KeyPress, 'key' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>, mac: boolean = isMac()): string {
  const key = e.key === 'Escape' ? 'Esc' : e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key
  const asWritten = !mac || STAYS_ON_CONTROL.has(e.key)
  const ctrl = asWritten ? e.ctrlKey : e.metaKey
  const cmd = asWritten && e.metaKey
  return [ctrl && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', cmd && 'Cmd', key].filter(Boolean).join('+')
}

/** The shortcut a key press is, or null. `mac` says whether Cmd stands for Ctrl (this computer's by default). */
export function matchShortcut(press: KeyPress, mac: boolean = isMac()): ShortcutId | null {
  const e = forPlatform(press, mac)
  if (!e) return null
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
    if (PANE_KEYS[e.key]) return PANE_KEYS[e.key]!
    if (e.key === ']') return 'nextSameKindTab'
    if (e.key === '[') return 'previousSameKindTab'
    if (letter(e, 'p')) return 'pinChat'
    if (letter(e, 'r')) return 'renameChat'
    return letter(e, 'w') ? 'closeEditorTabs' : null
  }
  if (!ctrl) {
    if (shift && e.key === 'Escape') return 'clearUnread'
    if (e.key === 'F6') return shift ? 'previousArea' : 'nextArea'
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
  if (!shift && e.key === ';') return 'sideQuestion'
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
  if (e.key === '=' || e.key === '+') return 'zoomIn'
  if (!shift && e.key === '-') return 'zoomOut'
  if (!shift && e.key === '0') return 'resetZoom'
  return null
}

/** The keys a person chose for some shortcuts, by shortcut, as the sheet shows them (`Ctrl+Shift+K`). */
export type ShortcutKeyChoices = Partial<Record<ShortcutId, string>>

interface KeyCombo {
  ctrl: boolean
  alt: boolean
  shift: boolean
  key: string
}

const NAMED_KEYS = ['Esc', 'Enter', 'Tab', 'Space', 'Backspace', 'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const
const FUNCTION_KEY = /^F([1-9]|1[0-2])$/

/**
 * Reads `Ctrl+Alt+Shift+Key`. A chosen shortcut must hold Ctrl or Alt (or be a function key), so
 * it never takes the keys typed into a box. Null when it is anything else.
 */
export function parseKeyCombo(text: string): KeyCombo | null {
  const parts = text.split('+')
  let key = parts.pop() ?? ''
  if (key === '' && parts.length && parts[parts.length - 1] === '') {
    parts.pop()
    key = '+'
  }
  if (new Set(parts).size !== parts.length) return null
  const combo: KeyCombo = { ctrl: false, alt: false, shift: false, key }
  for (const part of parts) {
    const word = part.toLowerCase()
    if (word === 'ctrl') combo.ctrl = true
    else if (word === 'alt') combo.alt = true
    else if (word === 'shift') combo.shift = true
    else return null
  }
  const named = (NAMED_KEYS as readonly string[]).includes(key) || FUNCTION_KEY.test(key)
  if (!named && !/^[!-~]$/.test(key)) return null
  if (key.length === 1) combo.key = key.toUpperCase()
  if (!combo.ctrl && !combo.alt && !FUNCTION_KEY.test(key)) return null
  return combo
}

/** The text a combination is stored and shown as, or null when it is not a usable shortcut. */
export function normalizeKeyCombo(text: string): string | null {
  const c = parseKeyCombo(text)
  if (!c) return null
  return [c.ctrl && 'Ctrl', c.alt && 'Alt', c.shift && 'Shift', c.key].filter(Boolean).join('+')
}

function eventKeyName(e: KeyPress): string {
  if (e.key === 'Escape') return 'Esc'
  if (e.key === ' ') return 'Space'
  return e.key.length === 1 ? e.key.toUpperCase() : e.key
}

function comboMatches(c: KeyCombo, e: KeyPress): boolean {
  if (e.metaKey || e.ctrlKey !== c.ctrl || e.altKey !== c.alt || e.getModifierState?.('AltGraph')) return false
  if (c.key.length === 1) {
    // Letters and digits go by the character typed (the key's place when it typed none of these).
    if (/^[A-Z0-9]$/.test(c.key)) {
      const place = /^[0-9]$/.test(c.key) ? `Digit${c.key}` : `Key${c.key}`
      return e.shiftKey === c.shift && (ascii(e) ? e.key.toUpperCase() === c.key : e.code === place)
    }
    return e.shiftKey === c.shift && e.key === c.key
  }
  return e.shiftKey === c.shift && eventKeyName(e) === c.key
}

/** The shortcut a key press is, with the keys a person chose for some of them; null when none. */
export function matchShortcutWith(press: KeyPress, choices?: ShortcutKeyChoices, mac: boolean = isMac()): ShortcutId | null {
  const e = forPlatform(press, mac)
  if (!e) return null
  if (choices && !e.isComposing && e.keyCode !== 229) {
    for (const [id, keys] of Object.entries(choices) as [ShortcutId, string][]) {
      const combo = parseKeyCombo(keys)
      if (combo && comboMatches(combo, e)) return id
    }
  }
  const id = matchShortcut(e, false)
  // A shortcut moved to other keys no longer answers to its first ones.
  return id && choices?.[id] ? null : id
}

/**
 * Whether a key press is these keys of a shortcut the app does not match itself (one the editor or
 * a page handles where the key is pressed): the keys chosen for it, else the ones it has.
 */
export function pressesShortcut(press: KeyPress, id: ShortcutId, choices?: ShortcutKeyChoices, mac: boolean = isMac()): boolean {
  const e = forPlatform(press, mac)
  const shortcut = SHORTCUTS.find((s) => s.id === id)
  if (!e || !shortcut || e.isComposing || e.keyCode === 229) return false
  return shortcutKeysNow(shortcut, choices).split(' / ').some((one) => {
    const combo = parseKeyCombo(one)
    return !!combo && comboMatches(combo, e)
  })
}

/** The keys a shortcut answers to now. */
export function shortcutKeysNow(shortcut: Shortcut, choices?: ShortcutKeyChoices): string {
  return (shortcut.id && choices?.[shortcut.id]) || shortcut.keys
}

/**
 * What already takes these keys, as its label, or null when they are free for `id`. Every row of the
 * list counts, also those the app only lists (a key the chat box or the editor handles itself).
 */
export function shortcutKeysTakenBy(id: ShortcutId, keys: string, choices?: ShortcutKeyChoices): string | null {
  const wanted = normalizeKeyCombo(keys)
  if (!wanted) return null
  // Copy, paste, cut, undo, redo and select all belong to the text box and the terminal.
  if (/^Ctrl\+[CVXZYA]$/i.test(wanted)) return 'Copy, paste and other editing keys'
  for (const shortcut of SHORTCUTS) {
    if (shortcut.id === id) continue
    const now = shortcutKeysNow(shortcut, choices)
    if (now.split(' / ').some((one) => normalizeKeyCombo(one) === wanted)) return shortcut.label
  }
  return null
}

/** The stored choices that can be kept: a known shortcut, usable keys, nothing else on them. */
export function validShortcutKeyChoices(raw: unknown): ShortcutKeyChoices | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const ids = new Set(SHORTCUTS.flatMap((s) => (s.id ? [s.id] : [])))
  const result: ShortcutKeyChoices = {}
  for (const [id, keys] of Object.entries(raw as Record<string, unknown>)) {
    if (!ids.has(id as ShortcutId) || typeof keys !== 'string') continue
    const normalized = normalizeKeyCombo(keys)
    if (!normalized || shortcutKeysTakenBy(id as ShortcutId, normalized, result)) continue
    result[id as ShortcutId] = normalized
  }
  return Object.keys(result).length ? result : undefined
}
