// What the app gives a Claude Code session on its command line beside its settings: the guide to the
// `oyakata` command (`--plugin-dir`) and the app's own tools (`--mcp-config`). An administrator may
// refuse those flags for everyone (`disableSideloadFlags`), and Claude Code then ends at once and says
// so. The rule is kept: the session is started again without them, and so are the ones after it.
//
// It is read from what Claude Code says, not from the administrator's settings: those come from files,
// the registry, a profile of the system or the account, and only Claude Code knows which hold.

import { stripVTControlCharacters } from 'node:util'

let refused = false

/** Whether Claude Code refused the flags since the app started. */
export const sideloadRefused = (): boolean => refused

/** Whether what a Claude Code that ended had said is that refusal. A terminal may break a word at its edge. */
export function saysSideloadRefused(said: string): boolean {
  return stripVTControlCharacters(said).replace(/\s+/g, '').includes('managedsettings(disableSideloadFlags)')
}

export function noteSideloadRefused(): void {
  refused = true
}

/** How much of a terminal's first output is kept to look for the refusal in. */
export const SIDELOAD_WORDS_MAX = 8_000
