// OSC 52: how a program in a terminal (an editor, tmux, an agent's copy command) puts text on the
// clipboard, by writing `ESC ] 52 ; <where> ; <base64 text> BEL`. `<where>` names the clipboard (`c`)
// or the selection (`p`, `s`, …), or none; all are taken as the one clipboard there is. A `?` in
// place of the text asks to read the clipboard back, which a program is never let do.

/** The most of a write's base64 text taken (about 96 KB of text); a longer one is passed over. */
export const OSC52_MAX_BASE64 = 128 * 1024

/**
 * The text an OSC 52 write puts on the clipboard (`data` is what follows `52;`), or null for none:
 * a request to read it, an empty one, one too long, or one that is not base64 of UTF-8 text.
 */
export function osc52Text(data: string, max = OSC52_MAX_BASE64): string | null {
  const at = data.indexOf(';')
  if (at < 0) return null
  const where = data.slice(0, at)
  const b64 = data.slice(at + 1).trim()
  if (!/^[cpqs0-7]*$/.test(where) || !b64 || b64 === '?' || b64.length > max) return null
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) return null
  try {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}
