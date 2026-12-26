/**
 * A text of the app as it reads on a Mac: "this computer" is this Mac, and in Japanese, where the
 * texts say コンピューター (or PC), that computer is the Mac. Another computer (別のコンピューター,
 * ほかのコンピューター), that one and your own (そのコンピューター, 自分のコンピューター: the one reached
 * over SSH or paired with), the current or connected one of a page opened from another, one named by
 * what is on it (リポジトリのあるコンピューター) and a laptop's screen size stay.
 */
const MARK = '\u0001'
const LETTER = /[A-Za-z0-9ぁ-んァ-ヶー一-龠]/

export function macWords(text: string): string {
  return text
    .replace(/\b([Tt])his computer\b/g, '$1his Mac')
    .replace(/(?<!別の ?|ほかの ?|それ以外の ?|ノート ?|のある ?|その ?|自分の ?|いまの ?|ペアリング中の ?|接続中の ?)(?:\bPC\b|コンピューター)/g, `${MARK}Mac${MARK}`)
    // Japanese runs on without spaces around コンピューター, but "Mac" is set off from the letters next to it.
    .replace(/(\S?)\s*\u0001Mac\u0001\s*(\S?)/g, (_m, before: string, after: string) =>
      `${before}${LETTER.test(before) ? ' ' : ''}Mac${LETTER.test(after) ? ' ' : ''}${after}`)
}
