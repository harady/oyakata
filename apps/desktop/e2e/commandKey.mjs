// The app's shortcuts are written with Ctrl, and on a Mac Command takes Ctrl's place
// (packages/core keyboardShortcuts.ts). The tests press them through this file, so one test runs
// the same on every platform. Keys meant for what runs in a terminal (Ctrl+C, Ctrl+U) and
// Control+Tab and Control+`, which stay Control on a Mac, are pressed as written, without these.

/** Whether the tests run on a Mac. */
export const mac = process.platform === 'darwin'

/** The key that stands for the app's Ctrl: Meta (Command) on a Mac, Control elsewhere. */
export const COMMAND = mac ? 'Meta' : 'Control'

// A Mac moves to the start or end of a text with Command and the up or down arrow.
const MAC_MOVES = { 'Control+Home': 'Meta+ArrowUp', 'Control+End': 'Meta+ArrowDown' }

/** A key combination written with Control (as Playwright names it), as this computer presses it. */
export function command(keys) {
  if (!mac || /\+(Tab|Backquote)$/.test(keys)) return keys
  return MAC_MOVES[keys] ?? keys.replace(/^Control\+/, 'Meta+')
}

/** Keys as the app shows them (`Ctrl+Shift+K`), as it shows them on this computer: a Mac's signs (`⇧⌘K`), where Ctrl+Tab and Ctrl+` stay on Control. */
export function shownKeys(text) {
  if (!mac) return text
  return text.replace(/\b((?:(?:Ctrl|Alt|Shift)\+)+)(Tab\b|`|click\b)?/g, (_, held, key = '') =>
    (/Tab|`/.test(key) && held.includes('Ctrl') ? '⌃' : '') + (held.includes('Alt') ? '⌥' : '') + (held.includes('Shift') ? '⇧' : '') +
    (!/Tab|`/.test(key) && held.includes('Ctrl') ? '⌘' : '') + (key === 'click' ? '+' : '') + key)
}
