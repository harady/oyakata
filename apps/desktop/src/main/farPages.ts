// The pages that show something of a folder on another machine: told to look again when that
// machine is reached, or was cut off (see onLookAgainFar).

import type { WebContents } from 'electron'
import { onLookAgainFar } from './farFolder'

const pages = new Set<WebContents>()

/** Notes that a page was told something of a folder elsewhere. */
export function showsElsewhere(page: WebContents): void {
  if (pages.has(page)) return
  pages.add(page)
  page.once('destroyed', () => pages.delete(page))
}

onLookAgainFar(() => {
  for (const page of pages) page.send('changes:look-again')
})
