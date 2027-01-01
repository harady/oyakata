// What is typed or pasted in a conversation goes into its message box, also when the keyboard is not in
// it: after a click on the words of a reply, or after another conversation was chosen with the mouse.
//
// Where nothing is selected, the box is given the keyboard at once, so that an input method composes
// from the first key (with no box focused there is none to compose in). That focus is only lent: until
// something is typed, the keys that scroll still scroll the conversation.

import { chatTerminal } from './chatTerminal'

/** What keeps the keys pressed in it. */
const KEEPS_KEYS = [
  'input', 'textarea', 'select', '[contenteditable]:not([contenteditable="false"])', 'iframe', 'webview',
  '.xterm', '.monaco-editor', '.right-side', '[role="textbox"]', '[role="combobox"]', '[role="menuitem"]',
  '[role="option"]', '[role="radio"]', '[role="checkbox"]', '[role="switch"]', '[role="slider"]',
  '[role="tree"]', '[role="grid"]', '[role="dialog"]', '[role="alertdialog"]',
].join(',')

/** While one of these is open, the keys are its own. */
const OPEN_OVER = '.options-menu, .tab-menu, .picker, .plus-menu, .app-menu-pop, .palette-overlay, .modal-backdrop, .image-viewer-backdrop, [role="menu"], [role="dialog"], [aria-modal="true"]'

/** What a click is for itself. */
const PRESSED = 'a, button, summary, input, textarea, select, label, img, video, audio, [role="button"], [contenteditable]'

/** What shows another conversation when clicked. */
const SHOWS_ANOTHER = '.sidebar button.session, .sidebar button.workbench, .pane .tab-row [role="tab"]'

/** A card asking for permission or an answer: its numbers and Enter go nowhere else. */
const ASKING = '.approval, .question-card'

const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])

const shown = (el: Element) => el.getClientRects().length > 0 && el.checkVisibility({ visibilityProperty: true })
const anyShown = (root: ParentNode, selector: string) => [...root.querySelectorAll(selector)].some(shown)

/** The message box of the conversation in the chosen pane, when it can be written in. */
function boxInUse(): { chat: HTMLElement; box: HTMLTextAreaElement } | null {
  if (anyShown(document, OPEN_OVER)) return null
  for (const chat of document.querySelectorAll<HTMLElement>('.pane.focused .chat[data-session-id]')) {
    const box = chat.querySelector<HTMLTextAreaElement>('.composer-box textarea')
    if (box && !box.disabled && shown(box)) return { chat, box }
  }
  return null
}

/** Gives the box the keyboard until something is typed or it goes elsewhere. */
function lend(box: HTMLTextAreaElement): void {
  box.focus({ preventScroll: true })
  box.dataset.lent = ''
  const done = () => {
    delete box.dataset.lent
    box.removeEventListener('blur', done)
    box.removeEventListener('input', done)
    box.removeEventListener('compositionstart', done)
  }
  box.addEventListener('blur', done)
  box.addEventListener('input', done)
  box.addEventListener('compositionstart', done)
}

/** A key that scrolls, pressed in a box that only holds the keyboard for what may be typed: the conversation takes it. */
function scrollInstead(e: KeyboardEvent): void {
  const box = e.target
  if (!(box instanceof HTMLTextAreaElement) || box.dataset.lent === undefined || box.value) return
  if (!SCROLL_KEYS.has(e.key) || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return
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
  const found = boxInUse()
  if (!found) return
  const number = /^[0-9]$/.test(e.key) || /^(Digit|Numpad)[0-9]$/.test(e.code)
  if (writes && number && anyShown(found.chat, ASKING)) return
  found.box.focus({ preventScroll: true })
  // Only the keyboard moves: nothing is taken from a draft that is not in sight of the person.
  if (deletes) e.preventDefault()
}

/** Starts watching (the computer's window only: on a phone a focused box brings up the keyboard). */
export function typeIntoComposer(): () => void {
  if (chatTerminal().remote) return () => {}
  // Where the last click on a conversation's words was, which a Shift+click selects from.
  let clicked: Range | null = null
  const onMouseDown = (e: MouseEvent) => {
    const box = document.activeElement
    if (!e.shiftKey || e.button !== 0 || !clicked?.startContainer.isConnected) return
    if (!(box instanceof HTMLTextAreaElement) || box.dataset.lent === undefined) return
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
    const at = words ? document.caretRangeFromPoint(e.clientX, e.clientY) : null
    // After the click has done its own work; the conversation chosen may take a moment to come.
    const give = (tries: number) => {
      const now = document.activeElement
      if (now && now !== document.body && now !== another && !now.matches('.chat-list')) return
      if (window.getSelection()?.isCollapsed === false) return
      const found = boxInUse()
      if (found && !anyShown(found.chat, ASKING)) {
        clicked = at
        lend(found.box)
      } else if (!found && another && tries > 1) setTimeout(() => give(tries - 1), 100)
    }
    setTimeout(() => give(5), 0)
  }
  window.addEventListener('keydown', scrollInstead, true)
  window.addEventListener('keydown', takeToBox)
  window.addEventListener('mousedown', onMouseDown, true)
  window.addEventListener('click', onClick, true)
  return () => {
    window.removeEventListener('keydown', scrollInstead, true)
    window.removeEventListener('keydown', takeToBox)
    window.removeEventListener('mousedown', onMouseDown, true)
    window.removeEventListener('click', onClick, true)
  }
}
