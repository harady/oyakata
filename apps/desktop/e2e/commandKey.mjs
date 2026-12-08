// The app's shortcuts are written with Ctrl, and on a Mac Command takes Ctrl's place
// (packages/core keyboardShortcuts.ts). The tests press them through this file, so one test runs
// the same on every platform. Keys meant for what runs in a terminal (Ctrl+C, Ctrl+U) and
// Control+Tab, which stays Control on a Mac, are pressed as written, without these.

/** Whether the tests run on a Mac. */
export const mac = process.platform === 'darwin'

/** The key that stands for the app's Ctrl: Meta (Command) on a Mac, Control elsewhere. */
export const COMMAND = mac ? 'Meta' : 'Control'

// A Mac moves to the start or end of a text with Command and the up or down arrow.
const MAC_MOVES = { 'Control+Home': 'Meta+ArrowUp', 'Control+End': 'Meta+ArrowDown' }

/** A key combination written with Control (as Playwright names it), as this computer presses it. */
export function command(keys) {
  if (!mac) return keys
  return MAC_MOVES[keys] ?? keys.replace(/^Control\+/, 'Meta+')
}

/** Keys as the app shows them (`Ctrl+Shift+K`), as it shows them on this computer: Cmd on a Mac, but Ctrl+Tab stays. */
export function shownKeys(text) {
  return mac ? text.replace(/\bCtrl\+(?!(Shift\+)?Tab\b)/g, 'Cmd+') : text
}
