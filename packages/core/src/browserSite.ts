// Which site a page belongs to, as the person is asked about it: an agent is let into one site at a
// time (see main/agentBrowser.ts). Compared by what the URL parser made of the address, never by the
// text of it, so capital letters, a dot at the end or an address in other scripts give no way around.

export interface BrowserSite {
  /** What is compared: scheme, name and port. */
  key: string
  /** What the card shows. The name as it is sent out, so one in other scripts cannot pass for another. */
  name: string
  /** A page of this computer (localhost): one answer for all of them, whatever the port. */
  local: boolean
}

const LOCAL: BrowserSite = { key: 'local', name: 'localhost', local: true }

const isLocal = (host: string): boolean =>
  host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host)

/** The site of a page's address, or null for one that is no web site (a file, a data: address, a blank page). */
export function browserSite(address: string): BrowserSite | null {
  let url: URL
  try {
    url = new URL(address)
    // A page made by a site's own script is that site's.
    if (url.protocol === 'blob:') url = new URL(url.origin)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const host = url.hostname.replace(/\.$/, '')
  if (!host) return null
  if (isLocal(host)) return LOCAL
  const port = url.port ? `:${url.port}` : ''
  // The one name that is taken for the same: www. in front of a name that stands on its own.
  const bare = host.startsWith('www.') && host.slice(4).includes('.') ? host.slice(4) : host
  return {
    key: `${url.protocol}//${bare}${port}`,
    name: `${url.protocol === 'http:' ? 'http://' : ''}${host}${port}`,
    local: false,
  }
}
