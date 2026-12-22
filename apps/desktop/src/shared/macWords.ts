/**
 * A text of the app as it reads on a Mac: "this computer" is this Mac, and in Japanese, where the
 * texts say PC, the PC is the Mac. Another computer (別の PC) and a laptop's screen size stay.
 */
export function macWords(text: string): string {
  return text.replace(/\b([Tt])his computer\b/g, '$1his Mac').replace(/この ?PC/g, 'この Mac').replace(/(?<!別の ?|ノート ?)\bPC\b/g, 'Mac')
}
