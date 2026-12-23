// Text the person reads to decide on (a command, a folder's place), with nothing in it unseen.

/**
 * What a reader would not see, or would take for something else: controls, marks that turn the text
 * around, characters of no width, blanks other than a space, and spaces at an end or in a row. The
 * wide space of Japanese is a blank as plain as a space, and folders are named with it.
 */
const UNSEEN = /(?![ \u3000])[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]|^[ \u3000]+|[ \u3000]+$|[ \u3000]{3,}/gu
/** What holds an emoji of several characters together: it is seen in how the emoji looks. */
const IN_EMOJI = /(?<=\p{Extended_Pictographic})\ufe0f|(?<=\p{Extended_Pictographic}[\ufe0f\p{Emoji_Modifier}]?)\u200d(?=\p{Extended_Pictographic})/gu

/** `text` with each of those spelled out, as `\u{202e}`. For showing only: it is not the text any more. */
export function seenText(text: string): string {
  const kept = new Set([...text.matchAll(IN_EMOJI)].map((m) => m.index))
  return text.replace(UNSEEN, (found, at: number) => (kept.has(at) ? found : [...found].map((c) => `\\u{${c.codePointAt(0)!.toString(16)}}`).join('')))
}
