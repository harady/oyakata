/** Opens a web page or file through the window's built-in browser. */
export const OPEN_IN_BROWSER_EVENT = 'oyakata:open-in-browser'

export function openInBrowser(url: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_IN_BROWSER_EVENT, { detail: url }))
}
