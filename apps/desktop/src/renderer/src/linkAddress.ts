/** Longest address shown in a link's hint before its middle is left out. */
const MAX_SHOWN = 80
const KEEP_END = 24

/**
 * A web address as the hint under the pointer shows it: whole when short, else its start (with the
 * domain, always) and its end joined by an ellipsis, so a long path never hides where it goes.
 * It cuts between characters (an emoji is one), and never repeats a part: when the start and the
 * end would meet, the address is shown whole.
 */
export function shownLinkAddress(address: string): string {
  const chars = Array.from(address.trim())
  if (chars.length <= MAX_SHOWN) return chars.join('')
  // Keep the scheme and domain whole, even if they alone are long.
  const head = Array.from(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i.exec(chars.join(''))?.[0] ?? '').length
  const keepStart = Math.max(head + 8, MAX_SHOWN - KEEP_END - 1)
  // Nothing would be left out: the two ends meet.
  if (keepStart + 1 + KEEP_END >= chars.length) return chars.join('')
  return `${chars.slice(0, keepStart).join('')}…${chars.slice(-KEEP_END).join('')}`
}
