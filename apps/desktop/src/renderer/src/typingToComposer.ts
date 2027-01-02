// What is typed or pasted in a conversation goes into its message box, also when the keyboard is not in
// it: after a click on the words of a reply, or after another conversation was chosen with the mouse.
//
// Where nothing is selected, the box is given the keyboard at once, so that an input method composes
// from the first key (with no box focused there is none to compose in). After a click on the words,
// that focus is only lent: until something is typed, the keys that scroll still scroll the conversation.

import { chatTerminal } from './chatTerminal'

/** What keeps the keys pressed in it. */
const KEEPS_KEYS = [
  'input', 'textarea', 'select', '[contenteditable]:not([contenteditable="false"])', 'iframe', 'webview',
  '.xterm', '.monaco-editor', '.right-side', '[role="textbox"]', '[role="combobox"]', '[role="menuitem"]',
  '[role="option"]', '[role="radio"]', '[role="checkbox"]', '[role="switch"]', '[role="slider"]',
  '[role="tree"]', '[role="grid"]', '[role="dialog"]', '[role="alertdialog"]',
].join(',')

/** While one of these is open, the keys are its own. */
export const OPEN_OVER = '.options-menu, .tab-menu, .picker, .plus-menu, .app-menu-pop, .palette-overlay, .modal-backdrop, .image-viewer-backdrop, [role="menu"], [role="dialog"], [aria-modal="true"]'

/** What a click is for itself. */
const PRESSED = 'a, button, summary, input, textarea, select, label, img, video, audio, [role="button"], [contenteditable]'

/** What shows another conversation when clicked. */
const SHOWS_ANOTHER = '.sidebar button.session, .sidebar button.workbench, .pane .tab-row [role="tab"]'

/** A card that asks the person something: while one shows, nothing is taken to the box. */
const ASKING = '.approval, .question-card'

const ENDS_THE_LOAN = ['blur', 'input', 'compositionstart', 'mousedown', 'paste', 'drop'] as const

/** In the box of a conversation just chosen, what brings words into it without typing them. */
const TAKES_UP = new Set(['ArrowUp', 'ArrowDown', 'ArrowRight', 'Tab'])

const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])

export const shown = (el: Element) => el.getClientRects().length > 0 && el.checkVisibility({ visibilityProperty: true })
export const anyShown = (root: ParentNode, selector: string) => [...root.querySelectorAll(selector)].some(shown)

/**
 * The message box of the conversation in a pane, when it can be written in: in `pane`, or else in
 * the chosen one.
 */
function boxInUse(pane?: Element): { chat: HTMLElement; box: HTMLTextAreaElement } | null {
  if (anyShown(document, OPEN_OVER)) return null
  const chats = pane ? pane.querySelectorAll<HTMLElement>('.chat[data-session-id]') : document.querySelectorAll<HTMLElement>('.pane.focused .chat[data-session-id]')
  for (const chat of chats) {
    const box = chat.querySelector<HTMLTextAreaElement>('.composer-box textarea')
    if (box && !box.disabled && shown(box)) return { chat, box }
  }
  return null
}

/** Around what had the keyboard: the card it was in, or itself. */
const PLACE = '.approval, .question-card, [role="dialog"], [role="alertdialog"]'

/** How soon after the person pressed in it a place that goes away was closed by that press. */
const CLOSED_BY_PRESS_MS = 2000

/** A card that asks for words to keep: however it closes, the box waits, as no press there closes it for the keys after. */
const NEVER_CLOSED_BY_PRESS = '.secret-card'

/** Held for another key: not a key by themselves. */
const MODIFIER_KEYS = new Set(['Control', 'Meta', 'Alt', 'Shift', 'AltGraph', 'OS'])

/**
 * Where the keyboard was last: the element, the place around it, and when it went away (0 while it is there).
 * `from`: a card of those that came to it from there (a find bar opened in one), whose keys it may still have.
 */
let had: { el: Element; place: Element; gone: number; from?: Element } | null = null
/** The person's last press that may close a card (a click on a button, Enter, Esc), if nothing was done after it: the place it was in, and when. */
let lastPress: { place: Element; at: number } | null = null
/**
 * What had the keyboard went away by itself: nothing is taken to a box until the person presses somewhere, writes in
 * a message box, or another conversation or pane is chosen (the one chosen as the wait began).
 */
let waitsForPress = false
let chosenAsWaitBegan: { pane: string | undefined; session: string | undefined } | null = null

/** The chosen pane and the conversation it shows, by their ids: a pane drawn again is still the same choice. */
function chosenNow(): { pane: string | undefined; session: string | undefined } {
  const chat = [...document.querySelectorAll<HTMLElement>('.pane.focused .chat[data-session-id]')].find(shown)
  return { pane: (chat?.closest<HTMLElement>('.pane[data-pane-id]') ?? document.querySelector<HTMLElement>('.pane.focused[data-pane-id]'))?.dataset.paneId, session: chat?.dataset.sessionId }
}

const placeOf = (el: Element) => el.closest(PLACE) ?? el

/** Where text is typed. */
const TEXT = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

/** What is watched while it has the keyboard: a card, or a field other than a message box. */
const watched = (el: Element) => !!el.closest(PLACE) || (el.matches(TEXT) && !el.closest('.composer-box'))

const watchGone = new MutationObserver(() => {
  if (had && !had.gone && !had.el.isConnected) {
    had.gone = performance.now()
    watchGone.disconnect()
  }
})

/**
 * The keyboard is nowhere because what had it went away, not by the person's press in it (a card
 * that closed, a field taken away, also while the app was left): what they go on typing was meant for
 * what is gone, so it is not taken to a message box until they press somewhere themselves.
 */
export function keysWaitForPress(): boolean {
  return settle(false)
}

/** `moved`: the keyboard is just being put somewhere, not by the person's press (F6, say, which the page is not told of). */
function settle(moved: boolean): boolean {
  if (waitsForPress) {
    const now = chosenNow()
    if (now.pane === chosenAsWaitBegan?.pane && now.session === chosenAsWaitBegan?.session) return true
    waitsForPress = false
    return false
  }
  const now = document.activeElement
  if (!had || had.el.isConnected || (!moved && now && now !== document.body)) return false
  const press = lastPress
  const gone = had.gone || performance.now()
  const fromGone = !!had.from && !had.from.isConnected
  const byPress = !had.place.matches(NEVER_CLOSED_BY_PRESS) && !fromGone && !!press && press.place === had.place && press.at <= gone && gone - press.at < CLOSED_BY_PRESS_MS
  had = null
  if (!byPress) {
    waitsForPress = true
    chosenAsWaitBegan = chosenNow()
  }
  return waitsForPress
}

function onFocusIn(e: FocusEvent): void {
  // What went away before the keyboard came here is settled first: it may still be meant for what went.
  settle(true)
  watchGone.disconnect()
  const before = had
  had = null
  if (!(e.target instanceof Element) || !watched(e.target)) return
  const from = before?.place.matches(NEVER_CLOSED_BY_PRESS) ? before.place : before?.from
  had = { el: e.target, place: placeOf(e.target), gone: 0, ...(from && from !== placeOf(e.target) ? { from } : {}) }
  watchGone.observe(document.body, { childList: true, subtree: true })
}

function onFocusOut(e: FocusEvent): void {
  const el = e.target
  if (!(el instanceof Element)) return
  // Once the keyboard has moved: left for nowhere while still there (a click on nothing) is not lost.
  // The app left keeps it where it was, and what goes away meanwhile is still lost when it comes back.
  // A field switched off (its answer is on the way) loses the keyboard too, but the person has not left it.
  setTimeout(() => {
    if (had?.el === el && el.isConnected && document.activeElement !== el && !(el.matches(TEXT) && el.matches(':disabled'))) {
      had = null
      watchGone.disconnect()
    }
  }, 0)
}

function onPress(e: Event): void {
  if (!e.isTrusted || !(e.target instanceof Element)) return
  if (e instanceof KeyboardEvent) {
    // Before the key moves the keyboard (Tab does): whether it was lost is settled where it was lost.
    keysWaitForPress()
    if (e.isComposing || e.repeat) return
    // Undone or done again with the keyboard nowhere, an earlier edit of a box would take the keyboard there.
    const command = window.oyakata.platform === 'darwin' ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
    if (waitsForPress && command && !e.altKey && /^[yz]$/i.test(e.key) && (!document.activeElement || document.activeElement === document.body)) e.preventDefault()
    const inText = !!e.target.closest(TEXT)
    // A key in a message box itself: the person writes there, as they mean to. No other key ends the wait, Tab or
    // a shortcut neither: it may still be meant for what went away; one that chooses another conversation does.
    if (e.target.closest('.composer-box textarea')) waitsForPress = false
    // Only a key that answers or closes a card counts; any other one done after it, it no longer does.
    // (In a field, Shift+Enter starts a line: it answers nothing.)
    if (!((e.key === 'Enter' && !(inText && e.shiftKey)) || e.key === 'Escape' || (e.key === ' ' && !inText))) {
      if (!MODIFIER_KEYS.has(e.key)) lastPress = null
      return
    }
  } else {
    settle(false)
    waitsForPress = false
    // A click in a field only puts the keyboard there: it closes nothing, and what was pressed before no longer does.
    if (e.target.closest(TEXT)) {
      lastPress = null
      return
    }
  }
  lastPress = { place: placeOf(e.target), at: performance.now() }
}

/** A card asks: a box that only has the keyboard on loan gives it back, to where it was. */
export function giveKeysBack(box: HTMLTextAreaElement | null): void {
  if (box?.dataset.lent === undefined) return
  pressed.get(box)?.focus({ preventScroll: true })
  if (document.activeElement === box) box.blur()
}

/** The row or tab whose click lent a box the keyboard: its own keys are still meant for it. */
const pressed = new WeakMap<HTMLTextAreaElement, HTMLElement>()

/**
 * Gives the box the keyboard after a press that was not on it, until something is typed, the box is
 * pressed or the keyboard goes elsewhere. `words`: after a click on the words of a conversation.
 */
function lend(box: HTMLTextAreaElement, how: 'words' | 'chosen', from?: HTMLElement): void {
  box.focus({ preventScroll: true })
  if (from) pressed.set(box, from)
  box.dataset.lent = how
  delete box.dataset.spared
  const done = () => {
    delete box.dataset.lent
    pressed.delete(box)
    for (const what of ENDS_THE_LOAN) box.removeEventListener(what, done)
  }
  for (const what of ENDS_THE_LOAN) box.addEventListener(what, done)
}

/**
 * A key pressed in a box that only has the keyboard for what may be typed. Nothing was written there
 * just now, so Enter sends nothing and Esc stops nothing the first time: a draft left in the box, or a
 * working agent, is not what the person was at. The keys that scroll go to the conversation clicked.
 */
function whileLent(e: KeyboardEvent): void {
  const box = e.target
  if (!(box instanceof HTMLTextAreaElement) || box.dataset.lent === undefined) return
  if (e.isComposing || e.keyCode === 229) return
  if (e.key === 'Escape' || (e.key === 'Enter' && (!e.shiftKey || e.ctrlKey || e.metaKey))) {
    // Only the first: after it the key does what it does. The loan goes on until the box is written in.
    if (box.dataset.spared === undefined) {
      box.dataset.spared = ''
      e.preventDefault()
      e.stopPropagation()
    } else if (e.key === 'Enter') delete box.dataset.lent
    return
  }
  // Just after a row or a tab was clicked, its keys (rename, its menu) still act on it.
  const row = pressed.get(box)
  if (row?.isConnected && !e.ctrlKey && !e.altKey && !e.metaKey && (e.key === 'F2' || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) {
    e.preventDefault()
    e.stopPropagation()
    row.focus()
    row.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, code: e.code, shiftKey: e.shiftKey, bubbles: true, cancelable: true }))
    return
  }
  // A prompt brought back or a suggestion taken is there to be sent: no Enter is held from it. The box
  // is still only on loan, as the person has neither pressed it nor typed in it.
  if (box.dataset.lent === 'chosen' && TAKES_UP.has(e.key)) box.dataset.spared = ''
  // After a click on the words, the keys that scroll read on, also with a draft in the box.
  const ends = e.key === 'Home' || e.key === 'End'
  if (box.dataset.lent !== 'words' || !SCROLL_KEYS.has(e.key) || e.altKey || ((e.ctrlKey || e.metaKey) && !ends)) return
  const list = box.closest('.chat')?.querySelector<HTMLElement>('.chat-list')
  if (!list) return
  e.preventDefault()
  e.stopPropagation()
  list.tabIndex = -1
  list.addEventListener('blur', () => list.removeAttribute('tabindex'), { once: true })
  list.focus({ preventScroll: true })
  const back = e.key === 'ArrowUp' || e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)
  const step = e.key.startsWith('Arrow') ? 40 : list.clientHeight * 0.875
  if (e.key === 'Home' || e.key === 'End') list.scrollTop = e.key === 'Home' ? 0 : list.scrollHeight
  else list.scrollBy({ top: back ? -step : step })
}

/** A key that writes, pastes or deletes, pressed outside any box: the box gets the keyboard before it acts. */
function takeToBox(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.isComposing) return
  const mac = window.oyakata.platform === 'darwin'
  const command = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  const paste = (!e.altKey && command && e.key.toLowerCase() === 'v') || (e.shiftKey && !e.ctrlKey && !e.metaKey && e.key === 'Insert')
  const plain = !e.ctrlKey && !e.metaKey && (!e.altKey || mac)
  const writes = plain && e.key !== ' ' && (e.key.length === 1 || e.key === 'Process' || (e.key === 'Unidentified' && e.keyCode === 229))
  const deletes = plain && !e.altKey && !e.shiftKey && (e.key === 'Backspace' || e.key === 'Delete')
  if (!paste && !writes && !deletes) return
  if (e.target instanceof Element && e.target.closest(KEEPS_KEYS)) return
  if (keysWaitForPress()) return
  // Pressed in a pane, a key is for its conversation only, also while another pane is the chosen one.
  const pane = e.target instanceof Element ? e.target.closest('.pane') ?? undefined : undefined
  const found = boxInUse(pane)
  if (!found || anyShown(found.chat, ASKING)) return
  // A delete only moves the keyboard: nothing is taken from a draft the person was not writing in.
  if (deletes) {
    e.preventDefault()
    lend(found.box, 'chosen')
  } else found.box.focus({ preventScroll: true })
}

/** Starts watching (the computer's window only: on a phone a focused box brings up the keyboard). */
export function typeIntoComposer(): () => void {
  if (chatTerminal().remote) return () => {}
  // Where the last click on a conversation's words was, which a Shift+click selects from.
  let clicked: Range | null = null
  const onMouseDown = (e: MouseEvent) => {
    const box = document.activeElement
    if (!e.shiftKey || e.button !== 0 || !clicked?.startContainer.isConnected) return
    if (!(box instanceof HTMLTextAreaElement) || box.dataset.lent !== 'words') return
    const list = e.target instanceof Element ? e.target.closest('.chat-list') : null
    const to = list?.contains(clicked.startContainer) ? document.caretRangeFromPoint(e.clientX, e.clientY) : null
    if (!to) return
    e.preventDefault()
    box.blur()
    window.getSelection()?.setBaseAndExtent(clicked.startContainer, clicked.startOffset, to.startContainer, to.startOffset)
  }
  const onClick = (e: MouseEvent) => {
    // Not a click made with a key, nor the second of a double click, which selects a word.
    if (e.detail !== 1 || e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return
    const target = e.target instanceof Element ? e.target : null
    const another = target?.closest<HTMLElement>(SHOWS_ANOTHER)
    const words = !another && !!target?.closest('.chat .chat-list') && !target.closest(PRESSED)
    if (!another && !words) return
    // A box that cannot be written in as the words are clicked is not given the keyboard later: by then it is no longer what the click asked for.
    if (words && !boxInUse()) return
    const at = words ? document.caretRangeFromPoint(e.clientX, e.clientY) : null
    // After the click has done its own work; the conversation chosen may take a moment to come.
    const give = (tries: number) => {
      const now = document.activeElement
      if (now && now !== document.body && now !== another && !now.matches('.chat-list')) return
      if (window.getSelection()?.isCollapsed === false) return
      const found = boxInUse()
      if (found && !anyShown(found.chat, ASKING)) {
        if (words) clicked = at
        lend(found.box, words ? 'words' : 'chosen', another ?? undefined)
      } else if (!found && another && tries > 1) setTimeout(() => give(tries - 1), 100)
    }
    setTimeout(() => give(5), 0)
  }
  window.addEventListener('keydown', whileLent, true)
  window.addEventListener('keydown', takeToBox)
  window.addEventListener('mousedown', onMouseDown, true)
  window.addEventListener('click', onClick, true)
  window.addEventListener('focusin', onFocusIn, true)
  window.addEventListener('focusout', onFocusOut, true)
  window.addEventListener('pointerdown', onPress, true)
  window.addEventListener('keydown', onPress, true)
  return () => {
    window.removeEventListener('focusin', onFocusIn, true)
    window.removeEventListener('focusout', onFocusOut, true)
    window.removeEventListener('pointerdown', onPress, true)
    window.removeEventListener('keydown', onPress, true)
    watchGone.disconnect()
    window.removeEventListener('keydown', whileLent, true)
    window.removeEventListener('keydown', takeToBox)
    window.removeEventListener('mousedown', onMouseDown, true)
    window.removeEventListener('click', onClick, true)
  }
}
