// The errors a page of the app's browser printed since it was loaded, so that an agent reading its
// tab hears of them too (see agentBrowser.ts). They are the web site's words: bounded in number and
// length, each on a line of its own, and handed over under the same warning as the page's text.

import type { WebContents } from 'electron'

/** The most lines kept of one page, and the most characters of each. */
export const PAGE_ERRORS_MAX = 20
export const PAGE_ERROR_CHARS = 300

interface Kept {
  lines: { origin: string; text: string; times: number }[]
  /** How many went to make room for later ones. */
  gone: number
}

const kept = new WeakMap<WebContents, Kept>()

/** `app.js:3`: the file's name alone, as an address may carry a key in its query. */
function place(source: string, line: number): string {
  if (!URL.canParse(source)) return ''
  const name = new URL(source).pathname.split('/').pop()
  return name ? `${name.slice(0, 80)}:${line} ` : ''
}

/**
 * The addresses in a message without their query, fragment and sign-in: the browser's own messages
 * name an address in full, keys and all.
 */
const bare = (message: string): string =>
  message.replace(/\b((?:https?|wss?|file|blob):\/\/)(?:[^\s'"<>/?#@]*@)?([^\s'"<>?#]*)(?:[?#][^\s'"<>]*)?/gi, '$1$2')

export function keepPageErrors(page: WebContents): void {
  // Only as a new page arrives: what an app does within its own page keeps what it printed.
  page.on('did-navigate', () => kept.delete(page))
  page.on('console-message', ({ level, message, lineNumber, sourceId, frame }) => {
    // The page's own frame: a frame within it is another page, often another site's. One detached is
    // of a page already left, whose words as it went arrive after the new one.
    if (level !== 'error' || !frame || frame.detached || frame.parent) return
    const { origin } = frame
    const of = kept.get(page) ?? { lines: [], gone: 0 }
    kept.set(page, of)
    const text = `${place(sourceId, lineNumber)}${bare(message.slice(0, PAGE_ERROR_CHARS * 10)).replace(/\s+/g, ' ').trim()}`.slice(0, PAGE_ERROR_CHARS)
    const last = of.lines.at(-1)
    if (last?.text === text && last.origin === origin) last.times++
    else if (of.lines.push({ origin, text, times: 1 }) > PAGE_ERRORS_MAX) of.gone += of.lines.shift()!.times
  })
}

/** What the reading of a page of `origin` ends with; '' when it printed no error. */
export function pageErrorsText(page: WebContents, origin: string): string {
  const of = kept.get(page)
  // Only what a page of the site being read printed: the person was asked about that one.
  const own = of?.lines.filter((l) => l.origin === origin)
  if (!of || !own?.length) return ''
  const lines = own.map((l) => `- ${l.text}${l.times > 1 ? ` (${l.times} times)` : ''}`)
  if (of.gone) lines.unshift(`(${of.gone} earlier ones are not shown)`)
  // A cut may fall within a character of two halves.
  return `\n\nErrors the page printed:\n${lines.join('\n')}`.toWellFormed()
}
