// Links in a chat that another app opens (a note, a task, an e-mail). The text is the agent's, so
// none opens by itself: the page asks first, naming the app and the address (appLinkDialog.tsx).

/** Schemes that show the computer's own files or settings, run something, or sign in to a machine: never offered. */
const NEVER = new Set([
  'http', 'https', 'file', 'ftp', 'javascript', 'data', 'vbscript', 'blob', 'about', 'chrome', 'chrome-extension', 'devtools', 'view-source',
  'res', 'shell', 'search', 'hcp', 'help', 'its', 'mk', 'jar', 'ldap', 'ldaps', 'applescript', 'x-man-page',
  'telnet', 'tn3270', 'rlogin', 'ssh', 'sftp', 'smb', 'afp', 'nfs', 'cifs', 'dav', 'davs', 'vnc', 'rdp',
])
/** Windows' own (settings, installers, troubleshooters, search), macOS' own, and this app's. */
const SYSTEM = /^(?:ms-|search-|windowsdefender|x-apple|oyakata(?:-|$))/

/** The scheme of an address another app opens (`obsidian` of `obsidian://open?…`), or null when it is none the app offers to open. */
export function appLinkScheme(url: unknown): string | null {
  if (typeof url !== 'string') return null
  const scheme = /^(?:([a-z][a-z0-9+.-]+):\/\/|(mailto):)[^\s\p{Cc}]+$/iu.exec(url)?.slice(1).find(Boolean)?.toLowerCase()
  return scheme && !NEVER.has(scheme) && !SYSTEM.test(scheme) ? scheme : null
}

/** Letters shown as they are: of scripts written left to right, and none that cannot be seen. */
const READABLE = /^(?!\p{Default_Ignorable_Code_Point})[\p{scx=Latin}\p{scx=Greek}\p{scx=Cyrillic}\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}]$/u
const readable = (text: string) => Array.from(text, (c) => (c <= '~' || READABLE.test(c) ? c : encodeURIComponent(c))).join('')

/** The address to show in the question: a name in it can be read, and what cannot be seen or turns the text around stays as its code. */
export function shownAppLink(url: string): string {
  return readable(url.toWellFormed().replace(/(?:%[89a-f][0-9a-f])+/gi, (coded) => {
    try {
      return readable(decodeURIComponent(coded))
    } catch {
      return coded
    }
  }))
}
