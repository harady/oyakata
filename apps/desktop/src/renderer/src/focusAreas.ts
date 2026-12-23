// F6 and Shift+F6: the keyboard goes round the areas of the window that are on screen, as it does in
// a browser or an editor: the sidebar, the conversation (or terminal) of the pane in use, its message
// box and the side panel. Each area gives the keyboard back to the control that had it last.

type Area = 'sidebar' | 'conversation' | 'composer' | 'side'

const ORDER: readonly Area[] = ['sidebar', 'conversation', 'composer', 'side']

const lastIn = new Map<Area, HTMLElement>()

const shown = (el: Element | null | undefined): el is HTMLElement => !!el && el.getClientRects().length > 0

/** The area an element belongs to, or null (the title bar, a dialog). */
function areaOf(el: Element | null): Area | null {
  if (!el) return null
  if (el.closest('.sidebar')) return 'sidebar'
  if (el.closest('.right-side')) return 'side'
  if (el.closest('.composer-box')) return 'composer'
  if (el.closest('.pane')) return 'conversation'
  return null
}

/** The pane the keyboard is in, else the one in use. */
function paneInUse(): HTMLElement | null {
  return document.activeElement?.closest<HTMLElement>('.pane') ?? document.querySelector<HTMLElement>('.pane.focused')
}

/** Where the keyboard goes in an area: the control that had it last, else the one that stands for the area. */
function targetOf(area: Area, pane: HTMLElement | null): HTMLElement | null {
  const kept = lastIn.get(area)
  if (kept?.isConnected && shown(kept) && (area === 'sidebar' || area === 'side' || pane?.contains(kept))) return kept
  const pick = (root: ParentNode | null, ...selectors: string[]) => {
    for (const selector of selectors) {
      const found = root?.querySelector<HTMLElement>(selector)
      if (shown(found)) return found
    }
    return null
  }
  switch (area) {
    case 'sidebar':
      return pick(document, '.sidebar button.session[aria-pressed="true"]', '.sidebar button.session', '.sidebar-list button')
    case 'conversation':
      return pick(pane, '.chat-list', '.xterm-helper-textarea', '.tab-row [role="tab"][aria-selected="true"]')
    case 'composer': {
      const box = pane?.querySelector<HTMLTextAreaElement>('.chat .composer-box textarea')
      return box && !box.disabled && shown(box) ? box : null
    }
    case 'side':
      return pick(document, '.right-side [role="tab"][aria-selected="true"]', '.right-side button')
  }
}

/** Puts the keyboard on an element, with the ring that says where it is (the log of a chat is not a control, so it is made one while it has the keyboard). */
function focusOn(el: HTMLElement): void {
  if (!el.matches('button, input, textarea, select, [tabindex]')) {
    el.tabIndex = -1
    el.addEventListener('blur', () => el.removeAttribute('tabindex'), { once: true })
  }
  el.focus({ focusVisible: true } as FocusOptions)
}

let tracking = false

/** Remembers where the keyboard was in each area (once). */
export function trackAreaFocus(): void {
  if (tracking) return
  tracking = true
  window.addEventListener('focusin', (e) => {
    const target = e.target instanceof HTMLElement ? e.target : null
    const area = areaOf(target)
    if (target && area) lastIn.set(area, target)
  }, true)
}

/** Moves the keyboard to the next area on screen (or the previous), going round. False when there is none to go to. */
export function moveFocusArea(step: 1 | -1): boolean {
  const pane = paneInUse()
  const here = areaOf(document.activeElement)
  const from = here ? ORDER.indexOf(here) : step === 1 ? -1 : ORDER.length
  for (let i = 1; i <= ORDER.length; i++) {
    const area = ORDER[(((from + step * i) % ORDER.length) + ORDER.length) % ORDER.length]!
    const target = targetOf(area, pane)
    if (!target || target === document.activeElement) continue
    focusOn(target)
    return true
  }
  return false
}

/**
 * After the keyboard's own pane went with a workbench switched by key: puts the keyboard in the
 * workbench now shown (its message box, else its conversation or terminal, else the sidebar), so it
 * is not left on the page. Looks a few times, as the panes come on screen a little later. Nothing
 * moves if the keyboard has found a place by then.
 */
export function landKeyboardInWindow(tries = 8): void {
  const active = document.activeElement
  if (active && active !== document.body && active.isConnected) return
  const pane = document.querySelector<HTMLElement>('.pane.focused') ?? document.querySelector<HTMLElement>('.pane')
  for (const area of ['composer', 'conversation', 'sidebar'] as const) {
    const target = targetOf(area, pane)
    if (target) {
      focusOn(target)
      return
    }
  }
  if (tries > 1) setTimeout(() => landKeyboardInWindow(tries - 1), 100)
}
