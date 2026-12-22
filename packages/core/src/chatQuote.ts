// Quoting part of an agent's reply in the message box. The quote is the selected text
// itself, marked as a Markdown block quote; the agent finds it in its own conversation, so
// where it came from is not sent.

/**
 * Selected text as a block quote: each line starts with "> " (an empty line is just ">"),
 * and a blank line follows, so what is typed next starts a new paragraph.
 * Empty when nothing but spaces was selected.
 */
export function formatChatQuote(selected: string): string {
  const lines = selected
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
  while (lines.length && !lines[0]) lines.shift()
  while (lines.length && !lines[lines.length - 1]) lines.pop()
  if (!lines.length) return ''
  return `${lines.map((line) => (line ? `> ${line}` : '>')).join('\n')}\n\n`
}

/**
 * Text selected in a file as a quote, headed by where it came from in the form an agent
 * reads as a file reference: "@src/a.ts#L3-5", or just "@src/a.ts" when no line range is
 * known (a rendered document has none). Empty when nothing but spaces was selected.
 */
export function formatFileQuote(path: string, firstLine: number, lastLine: number, selected: string): string {
  if (!selected.trim()) return ''
  // The quote drops blank lines at its ends, so the range follows what is quoted.
  const lines = selected.replace(/\r\n?/g, '\n').split('\n')
  let start = 0
  while (!lines[start]!.trim()) start++
  let end = lines.length - 1
  while (!lines[end]!.trim()) end--
  const first = firstLine + start
  const last = Math.max(first, lastLine - (lines.length - 1 - end))
  const range = firstLine < 1 ? '' : first === last ? `#L${first}` : `#L${first}-${last}`
  return formatChatQuote(`@${path}${range}\n${lines.slice(start).join('\n')}`)
}

/**
 * The draft with a quote added at its end, after a blank line when something is written
 * already. Nothing in the draft is replaced, and quoting the same text twice adds it twice.
 */
export function appendChatQuote(draft: string, quote: string): string {
  if (!quote) return draft
  if (!draft.trim()) return quote
  return `${draft.replace(/\s+$/, '')}\n\n${quote}`
}

/** How much of a message a reply quotes: enough to tell which one it is. */
export const REPLY_EXCERPT_MAX = 500

/**
 * The words of a sent message that a reply to it quotes: what it quoted itself is left out (so
 * replies do not nest), unless there is nothing else, and a long one ends in "\u2026".
 */
export function replyExcerpt(sent: string): string {
  const text = sent.replace(/\r\n?/g, '\n')
  const own = text.split('\n').filter((line) => !line.startsWith('>')).join('\n').trim()
  const words = Array.from(own || text.trim())
  if (words.length <= REPLY_EXCERPT_MAX) return words.join('')
  return `${words.slice(0, REPLY_EXCERPT_MAX - 1).join('').trimEnd()}\u2026`
}

/**
 * The message a reply sends: the quote, then what was typed. A command (`/...`, or `!...` for the
 * shell) goes as typed, since it is only read at the start.
 */
export function withReply(excerpt: string, text: string): string {
  if (!excerpt || /^\s*[/!]/.test(text)) return text
  return `${formatChatQuote(excerpt)}${text}`
}
