/** What cannot be seen, or changes the direction of the text around it; not a line break, a tab or a space. */
const UNSEEN = /(?![\n\t ])[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/gu

/** Text shown for the person to judge, with each letter that cannot be seen as its code: `<U+200B>`, or as `code` writes it. */
export function shownText(text: string, code = (letter: string) => `<U+${letter.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`): string {
  return text.replace(UNSEEN, (letter) => code(letter))
}

/**
 * A whole emoji, built when first asked for: the phone page loads this file too, and a browser
 * without the `v` flag (before Safari 17 or Chrome 112) would stop at it while loading.
 */
let emoji: RegExp | null | undefined
function wholeEmoji(): RegExp | null {
  if (emoji === undefined) {
    try {
      emoji = new RegExp('(\\p{RGI_Emoji})', 'v')
    } catch {
      emoji = null
    }
  }
  return emoji
}

/**
 * `shownText` for words written to be read: an emoji stays whole with the letters that join it, and
 * a wide or unbreakable space stays a space.
 */
export function shownWords(text: string): string {
  const whole = wholeEmoji()
  if (!whole) return shownText(text)
  // Split at whole emoji, which land at the odd places.
  return text.split(whole).map((part, i) => (i % 2 ? part : shownText(part, (letter) => (letter === '\u3000' || letter === '\u00a0' ? letter : shownText(letter))))).join('')
}
