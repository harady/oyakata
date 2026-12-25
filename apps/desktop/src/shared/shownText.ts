/** What cannot be seen, or changes the direction of the text around it; not a line break, a tab or a space. */
const UNSEEN = /(?![\n\t ])[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/gu

/** Text shown for the person to judge, with each letter that cannot be seen as its code: `<U+200B>`, or as `code` writes it. */
export function shownText(text: string, code = (letter: string) => `<U+${letter.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`): string {
  return text.replace(UNSEEN, (letter) => code(letter))
}
