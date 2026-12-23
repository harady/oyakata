/**
 * A text of the app as it reads on a Mac: "this computer" is this Mac, and in Japanese, where the
 * texts say コンピューター (or PC), that computer is the Mac. Another computer (別のコンピューター)
 * and a laptop's screen size stay.
 */
const MARK = '\u0001'

export function macWords(text: string): string {
  return text
    .replace(/\b([Tt])his computer\b/g, '$1his Mac')
    .replace(/(?<!別の ?|ノート ?)(?:\bPC\b|コンピューター)/g, `${MARK}Mac${MARK}`)
    .replace(/(\S?)\s*\u0001Mac\u0001\s*(\S?)/g, (_m, before: string, after: string) =>
      `${before}${before ? ' ' : ''}Mac${after && !/[、。，．！？）」』:：,.)]/.test(after) ? ' ' : ''}${after}`)
}
