// Where a link in words from GitHub leads, as it is written beside the link: what a link says and
// where it goes can differ, and a phone shows no address on hover.

const PATH_MAX = 60

/** The address a link may open and how it is shown (none when the link's own words are that address); null for one that opens nothing here. */
export function linkPlace(words: string, href: string | undefined): { href: string; place?: string } | null {
  // An address of the page this stands on (`docs/a.md`, `#top`) would lead into the app's own page.
  if (!href || !/^https?:\/\//i.test(href)) return null
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  const bare = (s: string) => s.trim().replace(/^https?:\/\//i, '').replace(/\/$/, '')
  // The host as the browser reads it: what stands before an "@" is not where it goes.
  const path = `${url.pathname}${url.search}${url.hash}`.replace(/\/$/, '')
  if (bare(words) === url.host + path) return { href }
  // Only what follows the host is cut: the start of a long one can look like another.
  return { href, place: `${url.protocol === 'http:' ? 'http://' : ''}${url.host}${path.length > PATH_MAX ? `${path.slice(0, PATH_MAX)}…` : path}` }
}
