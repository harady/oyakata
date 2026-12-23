// The session another computer's page has in its tab: one for each computer, apart from the browser's,
// so no agent working the browser reaches it. Its name says the one address it may load, which the
// main process holds it to whatever the app's page asks for.

import { otherComputerOrigin } from '@oyakata/core'

/** What the tab adds to its user agent; its page reads it (see mobile/pagePush.ts). */
export const COMPUTER_TAB_AGENT = 'OyakataTab/1'

const PREFIX = 'persist:oyakata-computer-'

export const computerPartition = (id: string): string => PREFIX + id

/** The one address a partition of these may load, or null when it is not one. */
export function computerPartitionOrigin(partition: unknown): string | null {
  return typeof partition === 'string' && partition.startsWith(PREFIX) ? otherComputerOrigin(partition.slice(PREFIX.length)) : null
}

/** Whether a request may leave that tab: to its own computer (the page, its calls and its live connection), or to nothing outside. */
export function computerRequestAllowed(origin: string, url: string): boolean {
  if (/^(data|blob):/i.test(url)) return true
  try {
    return new URL(url.replace(/^ws(s?):/i, 'http$1:')).origin === origin
  } catch {
    return false
  }
}
