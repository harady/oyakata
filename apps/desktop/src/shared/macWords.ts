/**
 * A text of the app as it reads on a Mac: "this computer" is this Mac, and in Japanese, where the
 * texts say コンピューター (or PC), that computer is the Mac. Another computer (別のコンピューター,
 * ほかのコンピューター), one named by what is on it (リポジトリのあるコンピューター: it may be one
 * reached over SSH) and a laptop's screen size stay.
 */
const MARK = '\u0001'
const LETTER = /[A-Za-z0-9ぁ-んァ-ヶー一-龠]/

export function macWords(text: string): string {
  return text
    .replace(/\b([Tt])his computer\b/g, '$1his Mac')
    .replace(/(?<!別の ?|ほかの ?|ノート ?|のある ?)(?:\bPC\b|コンピューター)/g, `${MARK}Mac${MARK}`)
    // Japanese runs on without spaces around コンピューター, but "Mac" is set off from the letters next to it.
    .replace(/(\S?)\s*\u0001Mac\u0001\s*(\S?)/g, (_m, before: string, after: string) =>
      `${before}${LETTER.test(before) ? ' ' : ''}Mac${LETTER.test(after) ? ' ' : ''}${after}`)
}
