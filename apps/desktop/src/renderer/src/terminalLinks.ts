import type { IBufferLine, ILink, Terminal } from '@xterm/xterm'
import { keysForPlatform, findPathsInLine, type FileLinkPosition, type Session } from '@oyakata/core'
import { LINK_MENU_EVENT, PREVIEW_HTML_LINK_EVENT, type TerminalLink } from './chatTerminal'
import { t } from './i18n'
import { openFile } from './files'
import { openInBrowser } from './browserOpen'
import { farLinkText, openFromSession } from './farLinks'
import { settingsSource } from './terminalState'
import { shownLinkAddress } from './linkAddress'

// A link, and the event asking for its menu, are the chat view's too (see chatTerminal.ts).
export { LINK_MENU_EVENT, PREVIEW_HTML_LINK_EVENT, type TerminalLink } from './chatTerminal'

/** The link under the pointer, for a right-click. */
let hovered: TerminalLink | null = null

/** The link under the pointer, if any. */
export function hoveredLink(): TerminalLink | null {
  return hovered
}

/** A terminal is gone: its link is no longer under the pointer. */
export function clearHoveredFor(sessionId: string): void {
  if (hovered?.sessionId === sessionId) hovered = null
}

/** The same actions are available from a web link's plain click and from a right-click. */
export function showLinkMenu(e: MouseEvent, link: TerminalLink): void {
  const detail = { link, x: e.clientX, y: e.clientY, terminalSessionId: link.sessionId }
  window.dispatchEvent(new CustomEvent(LINK_MENU_EVENT, { detail }))
}

/** Where in its file a link leads, for the editor: the start of the line when it names no column. */
const placeIn = ({ position }: TerminalLink): FileLinkPosition | undefined => position && { line: position.line, column: position.column ?? 1 }

/** Modifier-click opens directly. The web-link setting only affects an unmodified click. */
export function openLink(e: MouseEvent, link: TerminalLink, term?: Terminal): void {
  if (e.button !== 0) return
  if (e.ctrlKey || e.metaKey) {
    if (link.kind === 'url') openWebLink(link.target, e.shiftKey, link.sessionId)
    // An HTML file is shown beside the session when it is in its folder, as from the chat; one named
    // with a line is for the editor.
    else if (!link.position && /\.html?$/i.test(link.target)) window.dispatchEvent(new CustomEvent(PREVIEW_HTML_LINK_EVENT, { detail: link }))
    else void openFile(link.target, link.cwd, undefined, placeIn(link), true)
  } else if (link.kind === 'url' && /^https?:\/\//i.test(link.target) &&
    term?.modes.mouseTrackingMode === 'none' && !term.hasSelection() && !e.altKey && !e.shiftKey) {
    const action = settingsSource()?.terminalUrlClick
    if (action === 'open') openWebLink(link.target, false, link.sessionId)
    else if (action !== 'modifier') showLinkMenu(e, link)
  }
}

/** `sessionId`: the session the link is of, for a page served on its machine. */
export function openWebLink(url: string, alternate: boolean, sessionId = ''): void {
  if (!/^https?:\/\//i.test(url)) return
  openWebLinkIn(url, (settingsSource()?.browserLinksInApp === true) !== alternate, sessionId)
}

/** Opens a web address in the built-in browser or in the system's. */
export function openWebLinkIn(url: string, inApp: boolean, sessionId: string): void {
  openFromSession(url, sessionId, inApp ? openInBrowser : (address) => void window.open(address))
}

/** Opens a web address in the browser, or a file in the app the system has for it (its menu's Open file). */
export function openTerminalLink(link: TerminalLink): void {
  if (link.kind === 'url') {
    // The main process sends http and https addresses to the browser and nothing else.
    if (/^https?:\/\//i.test(link.target)) openFromSession(link.target, link.sessionId, (address) => void window.open(address))
  } else {
    void openFile(link.target, link.cwd, undefined, placeIn(link))
  }
}

/** The pointer is on a link (or left it): remember it for a right-click, and say how it opens. */
export function pointAt(host: HTMLElement, e: MouseEvent | null, link: TerminalLink | null): void {
  hovered = e ? link : null
  if (!e) host.title = ''
  else if (link?.kind !== 'url' || !/^https?:\/\//i.test(link.target)) host.title = keysForPlatform(t('Ctrl+click to open'))
  else {
    const action = settingsSource()?.terminalUrlClick
    host.title = keysForPlatform(t(action === 'open' ? 'Click to open' : action === 'modifier' ? 'Ctrl+click to open' : 'Click for link actions'))
    // Where it goes: a program can mark text that says one thing as a link to another (OSC 8).
    host.title += `\n${shownLinkAddress(link.target)}`
    const there = farLinkText(link.target, link.sessionId)
    if (there) host.title += `\n${there}`
  }
}

/** Files on disk this session's output names, checked once each. */
const fileChecks = new Map<string, Promise<boolean>>()

function fileExists(path: string, cwd: string): Promise<boolean> {
  const key = `${cwd}\0${path}`
  let check = fileChecks.get(key)
  if (!check) {
    check = window.oyakata.fileExists(path, cwd)
    fileChecks.set(key, check)
    // A file made later gets its link once this answer is forgotten.
    setTimeout(() => fileChecks.delete(key), 30_000)
  }
  return check
}

/** A line's text, and the cell each character starts in (wide characters take two cells). */
function lineCells(line: IBufferLine, cols: number): { text: string; cells: number[] } {
  let text = ''
  const cells: number[] = []
  for (let x = 0; x < cols; x++) {
    const cell = line.getCell(x)
    if (!cell || cell.getWidth() === 0) continue
    const chars = cell.getChars() || ' '
    for (let i = 0; i < chars.length; i++) cells.push(x)
    text += chars
  }
  cells.push(cols)
  return { text, cells }
}

/** Links for the file paths on a line of the terminal (1-based `y`) that are there on disk. */
export function providePathLinks(term: Terminal, session: Session, host: HTMLElement, y: number, done: (links: ILink[] | undefined) => void, cwdNow: () => string): void {
  const line = term.buffer.active.getLine(y - 1)
  if (!line) return done(undefined)
  const { text, cells } = lineCells(line, term.cols)
  const found = findPathsInLine(text)
  if (!found.length) return done(undefined)
  // The folder it runs in now: a session moved to another folder keeps its terminal.
  const cwd = cwdNow()
  // A text with more than one reading (see PathInLine.others): the first that is there on disk.
  const readings = found.map((f) => [f, ...(f.others ?? [])])
  void Promise.all(readings.map((r) => Promise.all(r.map((x) => fileExists(x.path, cwd))))).then((there) => {
    const links = readings.flatMap((r, i): ILink[] => {
      const at = there[i]!.indexOf(true)
      if (at < 0) return []
      const f = r[at]!
      const link: TerminalLink = { kind: 'file', target: f.path, sessionId: session.id, cwd, ...(f.line ? { position: { line: f.line, ...(f.column ? { column: f.column } : {}) } } : {}) }
      return [
        {
          range: { start: { x: (cells[f.start] ?? 0) + 1, y }, end: { x: cells[f.end - 1] !== undefined ? cells[f.end - 1]! + 1 : term.cols, y } },
          text: text.slice(f.start, f.end),
          activate: (e) => openLink(e, link),
          hover: (e) => pointAt(host, e, link),
          leave: () => pointAt(host, null, null),
        },
      ]
    })
    done(links.length ? links : undefined)
  })
}
