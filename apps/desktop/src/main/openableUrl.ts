// Which addresses the app asks the OS to open (see outsideApp.ts). The OS hands an address to
// whatever program registered its scheme, and some of those act on what the address says (a
// search, a troubleshooter, an installer, a remote desktop). So only web pages and files in the
// code editors are opened. Apart from outsideApp.ts so it can be checked on its own.

/** Whether `url` is a web page (http, https) or one of `editorSchemes`' addresses. */
export function openableUrl(url: string, editorSchemes: readonly string[]): boolean {
  let scheme: string
  try {
    scheme = new URL(url).protocol.slice(0, -1).toLowerCase()
  } catch {
    return false
  }
  return scheme === 'http' || scheme === 'https' || editorSchemes.includes(scheme)
}
