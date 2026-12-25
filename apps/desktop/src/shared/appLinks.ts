// Links in a chat that another app opens (a note, a task, an e-mail). The text is the agent's, so
// none opens by itself: the page asks first, naming the app and the address (appLinkDialog.tsx).

/** Schemes that show the computer's own files or settings, run something, or sign in to a machine: never offered. */
const NEVER = new Set([
  'http', 'https', 'file', 'ftp', 'javascript', 'data', 'vbscript', 'blob', 'about', 'chrome', 'chrome-extension', 'devtools', 'view-source',
  'res', 'shell', 'search', 'hcp', 'help', 'its', 'mk', 'jar', 'ldap', 'ldaps', 'applescript', 'x-man-page',
  'telnet', 'tn3270', 'rlogin', 'ssh', 'sftp', 'smb', 'afp', 'nfs', 'cifs', 'dav', 'davs', 'vnc', 'rdp',
])
/** Windows' own (settings, installers, troubleshooters, search), and macOS' own. */
const SYSTEM = /^(?:ms-|search-|windowsdefender|x-apple)/

/** The scheme of an address another app opens (`obsidian` of `obsidian://open?…`), or null when it is none the app offers to open. */
export function appLinkScheme(url: unknown): string | null {
  if (typeof url !== 'string') return null
  const scheme = /^(?:([a-z][a-z0-9+.-]+):\/\/|(mailto):)[^\s\p{Cc}]+$/iu.exec(url)?.slice(1).find(Boolean)?.toLowerCase()
  return scheme && !NEVER.has(scheme) && !SYSTEM.test(scheme) ? scheme : null
}
