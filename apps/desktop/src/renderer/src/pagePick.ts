// Picking a part of a web page in the app's browser: run in the page itself (see browser.tsx), it
// outlines the part under the pointer, names it, and on a click tells what it is: a selector, its
// HTML, the styles that make its look, where it is in the code when a development build says, the
// words it shows, and where it is on the page (for its picture). Esc, or the page let go of, picks nothing. While
// it picks, the page gets no clicks.
//
// It is sent to the page as source (Function.toString), so it uses nothing from outside itself.

import type { PickedElement } from '@oyakata/core'

/** What the page says of the part picked: the part, and where it is in the page's view. */
export type PickResult = Omit<PickedElement, 'url'> & { url: string; rect: { x: number; y: number; width: number; height: number } }

function pickInPage(): Promise<PickResult | null> {
  type Picker = { cancel: () => void }
  const w = window as unknown as { __oyakataPick?: Picker }
  w.__oyakataPick?.cancel()
  return new Promise((done) => {
    const top = '2147483647'
    const box = document.createElement('div')
    box.setAttribute('data-oyakata-pick', '')
    box.style.cssText = `position:fixed;pointer-events:none;z-index:${top};outline:2px solid #2563eb;background:rgba(37,99,235,.12);border-radius:2px;display:none;`
    const tag = document.createElement('div')
    tag.setAttribute('data-oyakata-pick', '')
    tag.style.cssText = `position:fixed;pointer-events:none;z-index:${top};background:#2563eb;color:#fff;font:12px/1.4 system-ui,sans-serif;padding:1px 6px;border-radius:3px;white-space:nowrap;display:none;`
    document.documentElement.append(box, tag)
    const cursorWas = document.documentElement.style.cursor
    let current: Element | null = null

    const labelOf = (el: Element): string => {
      const id = el.id ? `#${el.id}` : ''
      const classes = [...el.classList].slice(0, 3).map((c) => `.${c}`).join('')
      return `${el.tagName.toLowerCase()}${id}${classes}`
    }
    const show = (el: Element) => {
      const r = el.getBoundingClientRect()
      box.style.display = tag.style.display = 'block'
      box.style.left = `${r.left}px`
      box.style.top = `${r.top}px`
      box.style.width = `${r.width}px`
      box.style.height = `${r.height}px`
      tag.textContent = `${labelOf(el)}  ${Math.round(r.width)}×${Math.round(r.height)}`
      const below = r.top < 22
      tag.style.left = `${Math.max(0, r.left)}px`
      tag.style.top = `${below ? Math.min(window.innerHeight - 20, r.bottom + 2) : r.top - 20}px`
    }
    const unique = (sel: string) => {
      try {
        return document.querySelectorAll(sel).length === 1
      } catch {
        return false
      }
    }
    const selectorOf = (el: Element): string => {
      const parts: string[] = []
      let node: Element | null = el
      while (node && node !== document.documentElement && parts.length < 6) {
        if (node.id && unique(`#${CSS.escape(node.id)}`)) {
          parts.unshift(`#${CSS.escape(node.id)}`)
          break
        }
        let part = node.tagName.toLowerCase()
        const classes = [...node.classList].slice(0, 2).map((c) => `.${CSS.escape(c)}`).join('')
        part += classes
        const parent: Element | null = node.parentElement
        if (parent) {
          const same = [...parent.children].filter((c) => c.tagName === node!.tagName)
          if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`
        }
        parts.unshift(part)
        if (unique(parts.join(' > '))) break
        node = parent
      }
      return parts.join(' > ')
    }
    // The styles that make how a part looks; those at a usual value say nothing.
    const STYLE_NAMES = [
      'display', 'position', 'margin', 'padding', 'color', 'background-color', 'background-image', 'border', 'border-radius',
      'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-align', 'text-decoration-line',
      'gap', 'flex-direction', 'justify-content', 'align-items', 'grid-template-columns', 'box-shadow', 'opacity', 'overflow', 'z-index',
    ]
    const USUAL = new Set(['', 'none', 'normal', 'auto', '0px', 'rgba(0, 0, 0, 0)', 'visible', 'static', 'start', 'row', 'stretch'])
    const stylesOf = (el: Element): [string, string][] => {
      const cs = getComputedStyle(el)
      return STYLE_NAMES.flatMap((name): [string, string][] => {
        const value = cs.getPropertyValue(name).trim()
        if (USUAL.has(value) || (name === 'opacity' && value === '1') || (name === 'border' && /^0px /.test(value))) return []
        return [[name, value]]
      })
    }
    // Where a development build says the part is made: React's record of it, the attributes some
    // build tools add, or the file of a Vue component. React up to 18 records the file and line;
    // React 19 records only the call that made the part, whose line is in the code as served,
    // not as written, so only its file is told.
    const sourceOf = (el: Element): string | undefined => {
      const short = (file: string) =>
        file
          .replace(/[?#].*$/, '')
          .replace(/^(webpack-internal|webpack|turbopack):\/\/\/(\[project\]\/|\.\/)?/, '')
          .replace(/^https?:\/\/[^/]+\//, '')
          .replace(/^file:\/\/\/?/, '/')
          .replace(/^.*?\/(src|app|pages|components)\//, '$1/')
      type Fiber = {
        _debugSource?: { fileName?: string; lineNumber?: number }
        _debugOwner?: Fiber
        _debugStack?: { stack?: string }
        return?: Fiber
      }
      const fiberKey = Object.keys(el).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'))
      const first = fiberKey ? (el as unknown as Record<string, Fiber>)[fiberKey] : undefined
      let fiber = first
      for (let i = 0; fiber && i < 30; i++) {
        const at = fiber._debugSource ?? fiber._debugOwner?._debugSource
        if (at?.fileName && at.lineNumber) return `${short(at.fileName)}:${at.lineNumber}`
        fiber = fiber.return
      }
      fiber = first
      for (let i = 0; fiber && i < 30; i++) {
        // The first call outside React and the build tool's own files is where the part is made.
        const frames = (fiber._debugStack?.stack ?? '').split('\n').slice(1)
        for (const frame of frames) {
          const url = /\(?((?:https?|file|webpack[\w-]*|turbopack):\/\/[^\s)]+?)(?::\d+){1,2}\)?\s*$/.exec(frame)?.[1]
          if (url && !/\/(node_modules|\.vite|_next\/static\/chunks|@vite|@react-refresh)\/|react-dom|react-jsx|jsx-dev-runtime/.test(url)) return short(url)
        }
        fiber = fiber.return
      }
      const marked = el.closest('[data-inspector-relative-path],[data-source],[data-loc]')
      if (marked) {
        const path = marked.getAttribute('data-inspector-relative-path')
        if (path) return `${path}:${marked.getAttribute('data-inspector-line') ?? ''}`.replace(/:$/, '')
        const at = marked.getAttribute('data-source') ?? marked.getAttribute('data-loc')
        if (at) return short(at)
      }
      let vue = (el as unknown as { __vueParentComponent?: { type?: { __file?: string }; parent?: unknown } }).__vueParentComponent
      for (let i = 0; vue && i < 20; i++) {
        if (vue.type?.__file) return short(vue.type.__file)
        vue = vue.parent as typeof vue
      }
      return undefined
    }

    // The words a part shows, on one line and cut short (200, as PAGE_NOTE_TEXT_CHARS), or what
    // it is called when it shows none (an icon's label, a field's placeholder).
    const textOf = (el: Element): string | undefined => {
      const shown = ((el as HTMLElement).innerText ?? el.textContent ?? '').slice(0, 2000)
      const said = shown.trim() ? shown : (el.getAttribute('aria-label') ?? el.getAttribute('alt') ?? el.getAttribute('placeholder') ?? el.getAttribute('title') ?? '')
      const line = said.replace(/\s+/g, ' ').trim()
      return line ? line.slice(0, 200) : undefined
    }
    const under = (x: number, y: number): Element | null => {
      const el = document.elementFromPoint(x, y)
      return el && !el.hasAttribute('data-oyakata-pick') ? el : null
    }
    const stop = (e: Event) => {
      e.preventDefault()
      e.stopPropagation()
      e.stopImmediatePropagation()
    }
    const move = (e: MouseEvent) => {
      const el = under(e.clientX, e.clientY)
      if (el && el !== current) {
        current = el
        show(el)
      }
    }
    const click = (e: MouseEvent) => {
      stop(e)
      const el = under(e.clientX, e.clientY) ?? current
      if (!el) return
      const r = el.getBoundingClientRect()
      const result: PickResult = {
        url: location.href,
        selector: selectorOf(el),
        label: labelOf(el),
        width: r.width,
        height: r.height,
        html: el.outerHTML.slice(0, 20000),
        styles: stylesOf(el),
        source: sourceOf(el),
        text: textOf(el),
        rect: { x: r.left, y: r.top, width: r.width, height: r.height },
      }
      finish(result)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      stop(e)
      finish(null)
    }
    const blocked = ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'auxclick', 'contextmenu'] as const
    const finish = (result: PickResult | null) => {
      window.removeEventListener('mousemove', move, true)
      window.removeEventListener('click', click, true)
      window.removeEventListener('keydown', key, true)
      for (const name of blocked) window.removeEventListener(name, stop, true)
      box.remove()
      tag.remove()
      document.documentElement.style.cursor = cursorWas
      if (w.__oyakataPick === picker) delete w.__oyakataPick
      // Told once the outline is off the screen, so the part's picture is taken without it.
      requestAnimationFrame(() => requestAnimationFrame(() => done(result)))
    }
    const picker: Picker = { cancel: () => finish(null) }
    w.__oyakataPick = picker
    window.addEventListener('mousemove', move, true)
    window.addEventListener('click', click, true)
    window.addEventListener('keydown', key, true)
    for (const name of blocked) window.addEventListener(name, stop, true)
    document.documentElement.style.cursor = 'crosshair'
  })
}

/** The source to run in a page to pick a part of it (resolves to null when nothing is picked). */
export const PICK_SCRIPT = `(${pickInPage.toString()})()`
/** The source that stops a pick under way in a page. */
export const CANCEL_PICK_SCRIPT = 'window.__oyakataPick && window.__oyakataPick.cancel()'
