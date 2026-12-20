// A Git address typed into the page, made safe to hand to `git clone`. The address comes from outside
// (typed or pasted), and git is started with it as one argument, never through a shell. Only https and
// ssh addresses are taken, and nothing that git could read as an option. A password inside an address
// is never shown or recorded: it is hidden from every text shown, and taken out of the clone's remote.

export type CloneAddress =
  | { ok: true; url: string; name: string }
  | { ok: false; reason: 'empty' | 'option' | 'scheme' | 'invalid' }

const HOST = '[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?'
// ssh://[user@]host[:port]/path and https://[user[:password]@]host[:port]/path
const URL_FORM = new RegExp(`^(https|ssh)://(?:([^\\s/@:]+)(?::([^\\s/@]*))?@)?(${HOST}|\\[[0-9A-Fa-f:.]+\\])(?::([0-9]{1,5}))?/([^\\s]+)$`)
// user@host:path (what GitHub offers as "SSH")
const SCP_FORM = new RegExp(`^([A-Za-z0-9._-]+)@(${HOST}):(?!/)([^\\s]+)$`)

/** The folder name a repository gets: its last path part, without `.git`; null when nothing safe is left. */
export function cloneFolderName(path: string): string | null {
  const last = path.replace(/[?#].*$/, '').split(/[/:]/).filter(Boolean).pop() ?? ''
  const name = last.replace(/\.git$/i, '')
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(name) || /^\.+$/.test(name)) return null
  return name
}

/** Whether a path has a part that goes up a folder or is empty (`a/../b`, `a//b`). */
function oddPath(path: string): boolean {
  return path.replace(/[?#].*$/, '').split('/').some((part, i, all) => part === '..' || part === '.' || (part === '' && i < all.length - 1))
}

export function cloneAddress(text: unknown): CloneAddress {
  if (typeof text !== 'string') return { ok: false, reason: 'invalid' }
  const address = text.trim()
  if (address === '') return { ok: false, reason: 'empty' }
  // Anything git could take as an option, and anything with a control character or a space.
  if (address.startsWith('-')) return { ok: false, reason: 'option' }
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(address) || address.length > 2000) return { ok: false, reason: 'invalid' }
  const url = URL_FORM.exec(address)
  if (url) {
    const [, scheme, user, password, , port, path] = url
    // A password in an ssh address is not used by git and would not be hidden: ask for a key or agent instead.
    if (scheme === 'ssh' && password !== undefined) return { ok: false, reason: 'invalid' }
    if (user?.startsWith('-') || (port !== undefined && Number(port) > 65535) || oddPath(path!)) return { ok: false, reason: 'invalid' }
    const name = cloneFolderName(path!)
    return name ? { ok: true, url: address, name } : { ok: false, reason: 'invalid' }
  }
  const scp = SCP_FORM.exec(address)
  if (scp) {
    if (oddPath(scp[3]!)) return { ok: false, reason: 'invalid' }
    const name = cloneFolderName(scp[3]!)
    return name ? { ok: true, url: address, name } : { ok: false, reason: 'invalid' }
  }
  // Another scheme (http, git, file, ext::…), or a local path.
  return { ok: false, reason: /^[A-Za-z][A-Za-z0-9+.-]*:/.test(address) || address.includes('/') || address.includes('\\') ? 'scheme' : 'invalid' }
}

/** A text with everything before the last `@` of an https address hidden (a password, or a token used as the user name): `https://user:secret@host` → `https://***@host`. */
export function hidePassword(text: string): string {
  return text.replace(/(\bhttps?:\/\/)[^\s/]*@/gi, '$1***@')
}

/** The address as it may be kept: no password (and no token standing as the user name). */
export function addressWithoutPassword(url: string): string {
  return url.replace(/^(https?:\/\/)[^\s/@]*@/, '$1')
}

/** Whether an address carries a password or a token. */
export function addressHasPassword(url: string): boolean {
  return /^https?:\/\/[^\s/@]*@/.test(url)
}

/** The arguments of `git clone`: the address and the folder are after `--`, so neither can be an option, and only https and ssh are allowed. */
export function cloneArgs(url: string, folder: string): string[] {
  return ['-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'protocol.ssh.allow=always', 'clone', '--progress', '--no-recurse-submodules', '--', url, folder]
}

/** What git's progress output says last: `Receiving objects:  45% (…)` → the step and the percent. */
export function cloneProgress(output: string): { step: string; percent: number | null } | null {
  const lines = output.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^(Cloning into|Counting objects|Compressing objects|Receiving objects|Resolving deltas|Updating files|remote: [A-Za-z ]+?)(?:\s*:\s*|\s*\.\.\.)?\s*(?:(\d{1,3})%)?/.exec(lines[i]!)
    if (m) return { step: m[1]!.replace(/^remote: /, '').trim(), percent: m[2] === undefined ? null : Math.min(100, Number(m[2])) }
  }
  return null
}

/** The folder a folder is in: its path without the last part (the path itself when it has none). */
export function parentFolder(path: string | undefined): string {
  if (!path) return ''
  const trimmed = path.replace(/[\\/]+$/, '')
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  // A top-level folder is in the root, which keeps its separator (`C:\`, `/`); a root has no parent.
  if (cut < 0) return path
  const above = trimmed.slice(0, cut)
  return above === '' || /^[A-Za-z]:$/.test(above) ? trimmed.slice(0, cut + 1) : above
}

