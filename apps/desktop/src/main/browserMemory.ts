import { webContents, type WebContents } from 'electron'
import { browserPosition, canReleasePage, type BrowserPosition } from '../shared/browserMemory'
import { hasBrowserDownloads } from './browserDownloads'

// No page scripts share this world. Remember edits even if a site then removes the field.
// Do not read form values, copy page content or grant the guest access to the app.
const WORLD = 1001
const watchEdits = `(() => {
  window.edited = false
  for (const type of ['beforeinput', 'input', 'change', 'paste', 'drop', 'compositionstart']) {
    window.addEventListener(type, () => { window.edited = true }, true)
  }
})()`

// Skip editors, embedded documents and controls even when no edit was observed. Custom
// elements may have closed shadow trees, and a muted movie may never have made a sound.
const inspect = `(() => {
  // Replacing a guest loses its tab's session storage. Check only the count, never keys or values.
  if (window.sessionStorage.length !== 0 || window.edited !== false || document.readyState !== 'complete' || document.designMode !== 'off' ||
      document.querySelector('iframe,frame,object,embed,canvas,input:not([type=hidden]),textarea,select,[contenteditable],[role=textbox]')) return null
  for (const element of document.querySelectorAll('*')) {
    if (element.shadowRoot || element.localName.includes('-')) return null
    if (element instanceof HTMLMediaElement && (!element.paused || element.srcObject || element.currentTime !== 0)) return null
  }
  return { x: window.scrollX, y: window.scrollY }
})()`

// Unlike the check above, only what the person has begun counts here, not what a page is made of:
// most sites have a field or keep session data, and every one of them would stay.
const begun = `(() => window.edited === true || [...document.querySelectorAll('audio,video')].some((media) =>
  media.currentTime > 0 && !media.ended && !(media.muted && (media.loop || media.autoplay))))()`
/** A page that does not answer is judged by what was heard of it. */
const BEGUN_WAIT_MS = 2_000

interface Activity {
  playing: boolean
  editing: boolean
  /** Something was typed in the document there now. */
  editedHere: boolean
  navigation: number
}
const activity = new WeakMap<WebContents, Activity>()

export function watchBrowserPage(guest: WebContents): void {
  const state = { playing: false, editing: false, editedHere: false, navigation: 0 }
  activity.set(guest, state)
  guest.on('did-start-navigation', () => { state.navigation++ })
  guest.on('did-navigate', () => { state.editedHere = false })
  guest.on('media-started-playing', () => { state.playing = true })
  guest.on('media-paused', () => { state.playing = false })
  guest.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && !input.control && !input.meta &&
        (input.key.length === 1 || ['Delete', 'Backspace', 'Enter'].includes(input.key))) state.editing = state.editedHere = true
  })
  guest.on('dom-ready', () => {
    void guest.executeJavaScriptInIsolatedWorld(WORLD, [{ code: watchEdits }]).catch(() => {})
  })
}

/**
 * Whether a page out of the workbench on screen has something the person would lose with it: what they
 * wrote, audio or video partway through, a download, the developer tools, or an agent at work in it.
 */
export async function browserPageInUse(owner: WebContents, id: unknown, agentUsesGuest: (id: number) => boolean): Promise<boolean> {
  const guest = typeof id === 'number' && Number.isSafeInteger(id) ? webContents.fromId(id) : undefined
  const state = guest && activity.get(guest)
  if (!guest || !state || guest.isDestroyed() || guest.isCrashed() || guest.hostWebContents !== owner) return false
  if (guest.isCurrentlyAudible() || hasBrowserDownloads(guest) || agentUsesGuest(guest.id) || guest.isDevToolsOpened()) return true
  // What is typed in a page within the page is heard of only by its keys.
  if (state.editedHere && guest.mainFrame.frames.length > 0) return true
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(state.editedHere), BEGUN_WAIT_MS) })
  const answer = guest.executeJavaScriptInIsolatedWorld(WORLD, [{ code: begun }]).then((is) => is === true, () => state.editedHere)
  return Promise.race([answer, late]).finally(() => clearTimeout(timer))
}

/** Check both sides of the asynchronous document inspection. Fail closed on a lost guest or navigation. */
export async function idleBrowserPosition(owner: WebContents, id: unknown, url: unknown, agentUsesGuest: (id: number) => boolean): Promise<BrowserPosition | null> {
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || typeof url !== 'string') return null
  try {
    const guest = webContents.fromId(id)
    if (!guest) return null
    const state = activity.get(guest)
    if (!state) return null
    const navigation = state.navigation
    const idle = () => state.navigation === navigation && !guest.isDestroyed() && guest.hostWebContents === owner && guest.getURL() === url &&
      guest.mainFrame.frames.length === 0 && canReleasePage(url, {
        loading: guest.isLoading(),
        playing: state.playing || guest.isCurrentlyAudible(),
        editing: state.editing,
        downloading: hasBrowserDownloads(guest),
        agent: agentUsesGuest(guest.id),
        debugging: guest.isDevToolsOpened() || guest.debugger.isAttached(),
        hasHistory: guest.navigationHistory.length() !== 1,
      })
    if (!idle()) return null
    const position = browserPosition(await guest.executeJavaScriptInIsolatedWorld(WORLD, [{ code: inspect }]))
    return position && idle() ? position : null
  } catch {
    return null
  }
}
