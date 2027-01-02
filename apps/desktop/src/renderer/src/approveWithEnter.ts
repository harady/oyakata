// Enter answers "Yes" to the permission card of a chat, with the keyboard left where it is: in the
// empty message box, so that a word started there still goes to an input method from its first key.
// enterAllows.ts says when; here the page is read and the key is heard, in one place for the window,
// so that one press answers one card at most. The card shows its ↵ exactly while a press would count.
//
// An Enter that does not count is left alone: it does what it does without a card.

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { ApprovalRequest } from '@oyakata/core'
import { mayAllow, onceAndWhole, plainPress, Steady, type Scene } from './enterAllows'
import { anyShown, keysWaitForPress, OPEN_OVER, shown } from './typingToComposer'

/** What the message box of a card's chat knows. Without it (Your turn, a phone) Enter answers nothing. */
export interface BoxOfCard {
  /** Nothing typed, attached or quoted, and no message on its way. */
  empty: boolean
  /** Ctrl+Enter sends (see sendKeyChoice.ts). */
  enterIsNewLine: boolean
}

interface Card {
  el: HTMLElement
  yes: HTMLButtonElement | null
  /** See onceAndWhole: of its request, as it says it now. */
  whole: boolean
  says: string
  box: BoxOfCard
  busy: boolean
  /** Enter answered it: never twice. */
  taken: boolean
  /** The parts whose start, and whose end, were on screen since the card says what it says now. */
  seen: { start: WeakSet<Element>; end: WeakSet<Element> }
  steady: Steady
  tell: (ready: boolean) => void
  allow: () => void
}

/** The page changes often while other chats write: looked at once for all that changed meanwhile, and not at all while the person is elsewhere. */
const LOOK_AFTER_MS = 100

const cards = new Set<Card>()
/** Enter is down and has not been let go. */
let held = false
let composing = false
/** The keyboard is in another window, or in a page shown in this one. */
let left = false
let soonTimer: ReturnType<typeof setTimeout> | undefined
let dueTimer: ReturnType<typeof setTimeout> | undefined

const ASKS = '.approval, .question-card'

const inside = (el: Element, x: number, y: number) => {
  const at = document.elementFromPoint(x, y)
  return !!at && el.contains(at)
}

/** On screen and not covered: its corners (inside the rounded ones), and its middle. */
function uncovered(el: Element, inset: number): boolean {
  const r = el.getBoundingClientRect()
  if (!r.width || !r.height || r.left < 0 || r.top < 0 || r.right > window.innerWidth || r.bottom > window.innerHeight) return false
  const xs = [r.left + inset, r.right - inset]
  const ys = [r.top + inset, r.bottom - inset]
  return xs.every((x) => ys.every((y) => inside(el, x, y))) && inside(el, (r.left + r.right) / 2, (r.top + r.bottom) / 2)
}

const nothingSeen = (): Card['seen'] => ({ start: new WeakSet(), end: new WeakSet() })

/** The card, and what scrolls in it. */
const scrollers = (card: Card) => [card.el, ...card.el.querySelectorAll('.approval-detail, .approval-why')]

function sceneOf(card: Card): Scene {
  const { el, yes } = card
  const chat = el.closest('.chat')
  const box = chat?.querySelector<HTMLTextAreaElement>('.composer-box textarea') ?? null
  const now = document.activeElement
  const inView = !!yes && shown(el) && uncovered(el, 6) && uncovered(yes, 4)
  // Only what is on screen is seen.
  if (inView) {
    for (const part of scrollers(card)) {
      if (part.scrollTop <= 2) card.seen.start.add(part)
      if (part.scrollTop + part.clientHeight >= part.scrollHeight - 2) card.seen.end.add(part)
    }
  }
  const keyboard = !now || now === document.body ? 'nowhere' as const
    : box && now === box ? 'box' as const
    : chat?.contains(now) && now.matches('.chat-list') ? 'conversation' as const
    : 'elsewhere' as const
  const fields = [...(chat?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.composer textarea, .composer input:not([type="checkbox"], [type="radio"], [type="range"])') ?? [])]
  return {
    onceAndWhole: card.whole,
    offersYes: !!yes && !yes.disabled,
    answered: card.busy || card.taken,
    away: document.hidden || left,
    inView,
    seenToEnd: scrollers(card).every((part) => card.seen.start.has(part) && card.seen.end.has(part)),
    openOver: anyShown(document, `${OPEN_OVER}, dialog[open], [role="alertdialog"]:not(.approval)`),
    asksMore: !chat || [...chat.querySelectorAll(ASKS)].some((other) => other !== el && shown(other)),
    nothingWritten: !!box && card.box.empty && fields.every((field) => field.value === ''),
    composing,
    keyboard,
    lent: box?.dataset.lent !== undefined,
    waitsForPress: keysWaitForPress(),
    enterIsNewLine: card.box.enterIsNewLine,
    cardsShown: [...document.querySelectorAll(ASKS)].filter(shown).length,
  }
}

function placeOf(card: Card): string {
  return [card.el, card.yes].map((el) => {
    const r = el?.getBoundingClientRect()
    return r ? [r.left, r.top, r.width, r.height].map(Math.round).join() : ''
  }).join(' ')
}

/** Looks at every card now, shows or takes away its mark, and comes back when the next one is due. */
function look(): void {
  clearTimeout(soonTimer)
  clearTimeout(dueTimer)
  soonTimer = dueTimer = undefined
  const now = performance.now()
  let next = Infinity
  for (const card of cards) {
    card.steady.see(mayAllow(sceneOf(card)), `${placeOf(card)} ${card.says}`, now)
    const wait = card.steady.left(now)
    card.tell(wait === 0)
    if (wait) next = Math.min(next, wait)
  }
  if (next < Infinity) dueTimer = setTimeout(look, Math.ceil(next))
}

function lookSoon(): void {
  // Nothing counts then, and it is looked at anew as the person comes back.
  if (left || document.hidden) return
  soonTimer ??= setTimeout(look, LOOK_AFTER_MS)
}

function onKeyDown(e: KeyboardEvent): void {
  // A field taken away in the middle of a word may never say that the word ended.
  if (composing && !e.isComposing && e.keyCode !== 229) {
    composing = false
    for (const card of cards) card.steady.again()
  }
  if (e.key !== 'Enter') return
  const counts = plainPress(e, held)
  held = true
  look()
  const now = performance.now()
  const ready = [...cards].filter((card) => card.steady.left(now) === 0)
  const card = ready[0]
  if (counts && card && ready.length === 1) {
    e.preventDefault()
    e.stopImmediatePropagation()
    card.taken = true
    card.allow()
  }
  // One that did not count starts the count again too: pressing on and on never reaches a card.
  for (const each of cards) each.steady.again()
  look()
}

function onKeyUp(e: KeyboardEvent): void {
  if (e.key === 'Enter') held = false
}

function onComposing(e: Event): void {
  composing = e.type !== 'compositionend'
  look()
}

function onLeave(): void {
  left = true
  held = false
  look()
}

function onBack(): void {
  left = false
  // Counted from now, also when nothing said that the window was left.
  for (const card of cards) card.steady.again()
  look()
}

function onFocusOut(): void {
  // Once the keyboard has moved.
  queueMicrotask(look)
}

/** Where agents and programs write, often and much: what comes there moves no card, as it scrolls in a place of its own. */
const WRITTEN_TO = '.chat-list, .xterm'
const STANDS_OVER = `${OPEN_OVER}, ${ASKS}, dialog, [role="alertdialog"]`

const writtenTo = (at: EventTarget) => at instanceof Element && !!at.closest(WRITTEN_TO) && !at.closest(STANDS_OVER)

/** Whether a change may be one of a card, or of what stands over it, and not only more words in a chat. */
function matters({ target, addedNodes, removedNodes }: MutationRecord): boolean {
  if (!writtenTo(target)) return true
  return [...addedNodes, ...removedNodes].some((node) => node instanceof Element && (node.matches(STANDS_OVER) || !!node.querySelector(STANDS_OVER)))
}

const changes = new MutationObserver((records) => {
  if (!soonTimer && records.some(matters)) lookSoon()
})
const sizes = new ResizeObserver(look)

function onScroll(e: Event): void {
  // A chat that follows its reply scrolls with every line.
  if (e.target && !writtenTo(e.target)) lookSoon()
}

function watch(): void {
  // A card may come while the person is in another window.
  left = !document.hasFocus()
  composing = held = false
  document.addEventListener('keydown', onKeyDown, true)
  document.addEventListener('keyup', onKeyUp, true)
  document.addEventListener('compositionstart', onComposing, true)
  document.addEventListener('compositionupdate', onComposing, true)
  document.addEventListener('compositionend', onComposing, true)
  document.addEventListener('input', look, true)
  document.addEventListener('focusin', look, true)
  document.addEventListener('focusout', onFocusOut, true)
  document.addEventListener('scroll', onScroll, true)
  document.addEventListener('visibilitychange', look)
  window.addEventListener('blur', onLeave)
  window.addEventListener('focus', onBack)
  window.addEventListener('resize', look)
  // Menus, dialogs and other cards come and go, and panes move, by these.
  changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'open', 'disabled'] })
}

function unwatch(): void {
  clearTimeout(soonTimer)
  clearTimeout(dueTimer)
  soonTimer = dueTimer = undefined
  document.removeEventListener('keydown', onKeyDown, true)
  document.removeEventListener('keyup', onKeyUp, true)
  document.removeEventListener('compositionstart', onComposing, true)
  document.removeEventListener('compositionupdate', onComposing, true)
  document.removeEventListener('compositionend', onComposing, true)
  document.removeEventListener('input', look, true)
  document.removeEventListener('focusin', look, true)
  document.removeEventListener('focusout', onFocusOut, true)
  document.removeEventListener('scroll', onScroll, true)
  document.removeEventListener('visibilitychange', look)
  window.removeEventListener('blur', onLeave)
  window.removeEventListener('focus', onBack)
  window.removeEventListener('resize', look)
  changes.disconnect()
}

/**
 * Lets Enter answer a card, and says whether it would now. `el` and `yes` are the card and its Yes
 * as drawn (Yes is not there while the card shows something else).
 */
export function useEnterAllows(el: RefObject<HTMLElement | null>, yes: RefObject<HTMLButtonElement | null>, request: ApprovalRequest, busy: boolean, box: BoxOfCard | undefined, allow: () => void): boolean {
  const [ready, setReady] = useState(false)
  const card = useRef<Card | null>(null)
  const watched = !!box
  const says = JSON.stringify(request)
  useEffect(() => {
    if (!watched || !el.current) return
    const mine: Card = { el: el.current, yes: null, whole: false, says: '', box: { empty: false, enterIsNewLine: true }, busy: true, taken: false, seen: nothingSeen(), steady: new Steady(), tell: setReady, allow: () => {} }
    card.current = mine
    if (!cards.size) watch()
    cards.add(mine)
    sizes.observe(mine.el)
    const around = mine.el.closest('.composer')
    if (around) sizes.observe(around)
    return () => {
      card.current = null
      cards.delete(mine)
      sizes.unobserve(mine.el)
      // (Another card of the same chat would be watched on its own.)
      if (around) sizes.unobserve(around)
      if (!cards.size) unwatch()
    }
  }, [watched, el])
  // As the card is drawn now, before anything can be pressed on it.
  useLayoutEffect(() => bring())
  useEffect(() => bring(), [watched])
  function bring(): void {
    const mine = card.current
    if (!mine || !box || !el.current) return
    const same = mine.says === says && mine.busy === busy && mine.yes === yes.current && mine.box.empty === box.empty && mine.box.enterIsNewLine === box.enterIsNewLine && mine.el === el.current
    mine.allow = allow
    if (same) return
    // Other words on the same card are read anew, from their start to their end.
    if (mine.says !== says) Object.assign(mine, { seen: nothingSeen(), whole: onceAndWhole(request) })
    Object.assign(mine, { el: el.current, yes: yes.current, says, busy, box })
    look()
  }
  return ready && !!box
}
