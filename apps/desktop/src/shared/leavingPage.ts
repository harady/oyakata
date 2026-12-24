/** What a page is called when asking whether to leave it: its site or file, never its title, which the page chooses. */
export function leavingPageName(url: string): string {
  if (!URL.canParse(url)) return url
  const at = new URL(url)
  if (at.host) return at.host
  const file = at.pathname.split('/').pop() ?? ''
  try {
    return decodeURIComponent(file) || url
  } catch {
    return file
  }
}
