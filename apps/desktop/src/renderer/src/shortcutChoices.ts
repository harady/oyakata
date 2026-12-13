import { matchShortcutWith, type KeyPress, type ShortcutId, type ShortcutKeyChoices } from '@oyakata/core'

// The keys the person chose for shortcuts (settings.shortcutKeys). The window's key handlers read
// them here at the moment of a key press, so changing a choice needs no new subscription.
let current: ShortcutKeyChoices | undefined
let sent: string | undefined

export function setShortcutChoices(choices: ShortcutKeyChoices | undefined): void {
  current = choices
  // A page of the app's browser keeps its keys from the window, so the main process is told too.
  const text = JSON.stringify(choices ?? null)
  if (text === sent) return
  sent = text
  window.oyakata?.setBrowserShortcutKeys?.(choices)
}

/** The keys chosen for shortcuts now, for what handles its own keys (the editor). */
export const chosenShortcutKeys = (): ShortcutKeyChoices | undefined => current

/** The shortcut a key press is, by the list and the choices made. */
export function matchAppShortcut(e: KeyPress): ShortcutId | null {
  return matchShortcutWith(e, current)
}
