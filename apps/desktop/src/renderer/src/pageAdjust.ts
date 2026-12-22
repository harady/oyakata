// Trying a part's look on the page (Adjust on a note, see pageNotes.tsx): the text size, weight and
// colour, the background and the padding of the part a note is on are changed on the page itself,
// to see them before they are asked of an agent. Nothing is saved to the page: each value is put on
// the part's own `style` (so it wins over the page's sheets), what was there is kept, and Reset, a
// note sent or deleted, or the page loading again puts every part back as it was.
//
// The page-side function is sent to the page as source (Function.toString), so it uses nothing
// from outside itself.

import type { StyleChange } from '@oyakata/core'

/** The looks that can be adjusted, by their CSS names. */
export const ADJUST_NAMES = ['font-size', 'font-weight', 'color', 'background-color', 'padding'] as const
export type AdjustName = (typeof ADJUST_NAMES)[number]
/** Each look as the page computes it (`16px`, `700`, `rgb(0, 0, 0)`, `12px 20px`). */
export type AdjustValues = Record<AdjustName, string>

/** The weights offered. */
export const ADJUST_WEIGHTS = ['100', '200', '300', '400', '500', '600', '700', '800', '900'] as const

type Op = 'read' | 'set' | 'reset'

/** What a step gives back: the looks, `busy` when another note holds the part, or null (not found). */
export type AdjustReply = AdjustValues | 'busy' | null

function adjustInPage(op: Op, id: string, url: string, selector: string, tag: string, name: string, value: string): AdjustValues | 'busy' | null {
  type Held = { el: HTMLElement; first: Map<string, [string, string]> }
  const w = window as unknown as { __oyakataAdjust?: Map<string, Held> }
  const held = (w.__oyakataAdjust ??= new Map<string, Held>())
  let mine = held.get(id)
  if (op === 'reset') {
    if (mine) {
      for (const [n, [v, priority]] of mine.first) {
        if (v) mine.el.style.setProperty(n, v, priority)
        else mine.el.style.removeProperty(n)
      }
      held.delete(id)
    }
    return null
  }
  // The page the note was made on: another address (even in the same tab, after a link or the
  // history) is another page, whose part of the same selector is not the note's.
  const here = (a: string) => a.replace(/#.*$/, '')
  if (here(location.href) !== here(url)) return null
  // The same part again: the one held while it is in the page, else the one the selector finds alone.
  let el: Element | null = mine?.el.isConnected ? mine.el : null
  if (!el) {
    try {
      const found = document.querySelectorAll(selector)
      el = found.length === 1 ? found[0]! : null
    } catch {
      el = null
    }
  }
  if (!(el instanceof HTMLElement) || el.tagName.toLowerCase() !== tag) return null
  // One note at a time changes a part: a second would put back, in its turn, what the first changed.
  for (const [other, h] of held) if (other !== id && h.el === el) return 'busy'
  if (op === 'set') {
    if (!mine || mine.el !== el) {
      mine = { el, first: new Map() }
      held.set(id, mine)
    }
    // Padding is kept side by side, each as it was written (with its priority), as it is set as one.
    for (const n of name === 'padding' ? ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'] : [name]) {
      if (!mine.first.has(n)) mine.first.set(n, [el.style.getPropertyValue(n), el.style.getPropertyPriority(n)])
    }
    el.style.setProperty(name, value, 'important')
  }
  const cs = getComputedStyle(el)
  const sides = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft] as [string, string, string, string]
  // The shortest way to say the four: one, two (up and down, left and right) or four values.
  let padding = sides.join(' ')
  if (sides[0] === sides[1] && sides[1] === sides[2] && sides[2] === sides[3]) padding = sides[0]
  else if (sides[0] === sides[2] && sides[1] === sides[3]) padding = `${sides[0]} ${sides[1]}`
  return { 'font-size': cs.fontSize, 'font-weight': cs.fontWeight, color: cs.color, 'background-color': cs.backgroundColor, padding }
}

const FUNCTION = adjustInPage.toString()

/** The script that runs one step on the page (read, set one look, or put the part back). */
export function adjustScript(op: Op, noteId: string, url: string, selector: string, label: string, name = '', value = ''): string {
  const tag = label.split(/[#.]/)[0] ?? ''
  return `(${FUNCTION})(${[op, noteId, url, selector, tag, name, value].map((v) => JSON.stringify(v)).join(',')})`
}

/** What a script gave back, as looks; `busy` when another note holds the part, null when it was not found (or it is not a reply). */
export function adjustValuesOf(reply: unknown): AdjustValues | 'busy' | null {
  if (reply === 'busy') return 'busy'
  if (!reply || typeof reply !== 'object') return null
  const r = reply as Record<string, unknown>
  if (!ADJUST_NAMES.every((n) => typeof r[n] === 'string')) return null
  return Object.fromEntries(ADJUST_NAMES.map((n) => [n, r[n] as string])) as AdjustValues
}

/** The looks changed since the part was read, to tell an agent: name, what it was, what it is. */
export function adjustChanges(base: AdjustValues, now: AdjustValues): StyleChange[] {
  return ADJUST_NAMES.filter((n) => base[n] !== now[n]).map((n): StyleChange => [n, base[n], now[n]])
}

/** `rgb(37, 99, 235)` as `#2563eb`, for a colour field; white when it is no colour (or it is clear). */
export function hexOfColor(css: string): string {
  const m = /^rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/.exec(css)
  if (!m) return '#ffffff'
  return `#${[m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('')}`
}

/** A colour with nothing behind it (`rgba(0, 0, 0, 0)`): shown as none, not as black. */
export function isClearColor(css: string): boolean {
  return css === 'transparent' || /^rgba\(\s*\d+[ ,]+\d+[ ,]+\d+[ ,/]+0(\.0+)?\s*\)$/.test(css)
}
