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
 * The draft with a quote added at its end, after a blank line when something is written
 * already. Nothing in the draft is replaced, and quoting the same text twice adds it twice.
 */
export function appendChatQuote(draft: string, quote: string): string {
  if (!quote) return draft
  if (!draft.trim()) return quote
  return `${draft.replace(/\s+$/, '')}\n\n${quote}`
}
