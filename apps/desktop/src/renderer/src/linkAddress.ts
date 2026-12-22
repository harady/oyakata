/** Longest address shown in a link's hint before its middle is left out. */
const MAX_SHOWN = 80

/**
 * A web address as the hint under the pointer shows it: whole when short, else its start (with the
 * domain, always) and its end joined by an ellipsis, so a long path never hides where it goes.
 */
export function shownLinkAddress(address: string): string {
  const text = address.trim()
  if (text.length <= MAX_SHOWN) return text
  // Keep the scheme and domain whole, even if they alone are long.
  const head = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i.exec(text)?.[0] ?? ''
  const keepEnd = 24
  const keepStart = Math.max(head.length + 8, MAX_SHOWN - keepEnd - 1)
  return `${text.slice(0, keepStart)}…${text.slice(-keepEnd)}`
}
