// Which keys, pressed while a page of the app's browser has the focus, the app answers instead of
// the page. A page keeps every key press to itself, so the app sees them first (before-input-event)
// and reads them here, with the keys the person chose in the shortcut sheet.

import { matchShortcut, matchShortcutWith, type ShortcutId, type ShortcutKeyChoices } from '@oyakata/core'
import { isPaneMove, type PaneMove } from '../shared/api/browser.ts'

export type BrowserKey = PaneMove | 'copy-url' | 'reopen' | 'annotate' | 'find' | 'address' | 'new-tab' | 'close-tab' | 'zoom-in' | 'zoom-out' | 'zoom-reset' | 'area-next' | 'area-previous'

/** The parts of an Electron key press that matter here. */
export interface BrowserInput {
  type: string
  key: string
  code: string
  control: boolean
  shift: boolean
  alt: boolean
  meta: boolean
  isComposing?: boolean
}

// The shortcuts of the list that act in a page, and what each asks for. Chosen keys move these.
const CHOSEN: Partial<Record<ShortcutId, BrowserKey>> = {
  reopenClosedPage: 'reopen',
  annotateBrowser: 'annotate',
  findInTerminal: 'find',
  newTerminalTab: 'new-tab',
  closeTab: 'close-tab',
  copyPageUrl: 'copy-url',
  nextArea: 'area-next',
  previousArea: 'area-previous',
  paneLeft: 'paneLeft',
  paneRight: 'paneRight',
  paneUp: 'paneUp',
  paneDown: 'paneDown',
}

/**
 * What a key press in a page asks of the app, or null when the page keeps it. A shortcut moved to
 * other keys answers to the new keys only; the others answer to the keys they had (the platform's
 * main modifier with a letter, as before).
 */
export function browserKeyFor(input: BrowserInput, choices: ShortcutKeyChoices | undefined, platform: string = process.platform): BrowserKey | null {
  if (input.type !== 'keyDown' || input.isComposing) return null
  if (choices) {
    const id = matchShortcutWith({
      key: input.key, code: input.code, ctrlKey: input.control, shiftKey: input.shift, altKey: input.alt, metaKey: input.meta,
    }, choices, platform === 'darwin')
    const asked = id && choices[id] ? CHOSEN[id] : undefined
    if (asked) return asked
  }
  // F6 and Shift+F6 take the keyboard out of the page, on to the next area of the window.
  if (input.key === 'F6' && !input.control && !input.alt && !input.meta) {
    const id = input.shift ? 'previousArea' : 'nextArea'
    return choices?.[id] ? null : CHOSEN[id] ?? null
  }
  if (input.alt && input.key.startsWith('Arrow')) {
    const id = matchShortcut({ key: input.key, code: input.code, ctrlKey: input.control, shiftKey: input.shift, altKey: true, metaKey: input.meta }, platform === 'darwin')
    return id && isPaneMove(id) && !choices?.[id] ? id : null
  }
  const primary = platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta
  if (!primary || input.alt) return null
  const key = input.key.toLowerCase()
  const moved = (id: ShortcutId) => Boolean(choices?.[id])
  // The page's own zoom (Ctrl with =, + , - or 0; the shifted + and _ of a keyboard that needs Shift for them).
  if (key === '=' || key === '+') return 'zoom-in'
  if (key === '-' || key === '_') return 'zoom-out'
  if (key === '0' && !input.shift) return 'zoom-reset'
  if (input.shift) {
    if (key === 'c') return moved('copyPageUrl') ? null : 'copy-url'
    if (key === 't') return moved('reopenClosedPage') ? null : 'reopen'
    if (key === 's') return moved('annotateBrowser') ? null : 'annotate'
    return null
  }
  if (key === 'f') return moved('findInTerminal') ? null : 'find'
  if (key === 'l') return 'address'
  if (key === 't') return moved('newTerminalTab') ? null : 'new-tab'
  if (key === 'w') return moved('closeTab') ? null : 'close-tab'
  return null
}
