import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal } from '@xterm/xterm'
import { quietSelectionRedraws } from './xtermQuietSelection'
import { fitContrast } from './xtermContrast'
import { muteReplayReplies } from './xtermReplayInput'
import type { TerminalLink } from './chatTerminal'
import { claudePermissionOnScreen, drawsText, isTerminalShiftEnter, readAgentEndedMark, isTerminalYenKey, osc52Text, terminalClipboardWrites, terminalHistoryEnd, terminalHistoryRoom, claudeInputEmpty, claudeInputTyped, codexInputEmpty, selectorOpen, WEB_ADDRESS, type Session } from '@oyakata/core'
import type { TerminalEarlier, TerminalSize } from '../../shared/api'
import { dateLocale, t } from './i18n'
import { draggedFromList } from './dragOut'
import { droppedFiles } from './files'
import { entries, currentPool, poolElement, settingsSource, composing, lastInputAt, typedAfterMail, firstMessages, outputAt, startedIn } from './terminalState'
import type { Drawing, Entry } from './terminalTypes'
import { forgetInfo, mergeInfo } from './terminalStores'
import { hoveredLink, showLinkMenu, openLink, pointAt, providePathLinks } from './terminalLinks'
import { appearance, minimumContrast, terminalTheme } from './terminalAppearance'
import { replaying, bottomLines, claudeCursorAtPromptStart, screenLines } from './terminalScreen'
import { pasteFiles } from './terminalSend'
import { sendLeftoverMailFirst, LEFTOVER_KEY_DELAY_MS } from './terminalMail'

const screenListeners = new Map<string, Set<() => void>>()

/** Tells a view when a session's parsed screen may have changed. */
export function onScreenChange(id: string, listener: () => void): () => void {
  const listeners = screenListeners.get(id) ?? new Set()
  listeners.add(listener)
  screenListeners.set(id, listeners)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) screenListeners.delete(id)
  }
}

export function screenChanged(id: string): void {
  screenListeners.get(id)?.forEach((listener) => listener())
}

const selectionListeners = new Map<string, Set<() => void>>()

/** Tells a view when a session's selection (or what is scrolled into view with it) changes. */
export function onTerminalSelection(id: string, listener: () => void): () => void {
  const listeners = selectionListeners.get(id) ?? new Set()
  listeners.add(listener)
  selectionListeners.set(id, listeners)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) selectionListeners.delete(id)
  }
}

/** What a terminal sends as it gains or loses focus, once the program asks for it (focus reporting). */
const FOCUS_REPORT = /^\x1b\[[IO]$/
export const TERMINAL_MENU_EVENT = 'oyakata:terminal-menu'

/** Keys held back after an Enter of the app's own (see sendLeftoverMailFirst), per session, in order. */
const heldKeys = new Map<string, string>()

/** Whether keys are words typed or pasted into a box (not Enter, arrows or other control keys). */
const isTextKey = (data: string) => {
  const key = data.codePointAt(0) ?? 0
  return (key >= 32 && key !== 127) || data.startsWith('\x1b[200~')
}

/**
 * Sends keys to the terminal's process. While an Enter of the app's own is still going in (`hold`),
 * they wait a moment and go in order, so that they do not join the message it sends.
 */
function forwardKeys(id: string, data: string, hold: boolean): void {
  const waiting = heldKeys.get(id)
  if (waiting !== undefined) return void heldKeys.set(id, waiting + data)
  if (!hold) return void window.oyakata.write(id, data)
  heldKeys.set(id, data)
  setTimeout(() => {
    const keys = heldKeys.get(id)
    heldKeys.delete(id)
    if (keys) window.oyakata.write(id, keys)
  }, LEFTOVER_KEY_DELAY_MS)
}

/**
 * Draws what was printed before the process now running, and moves the screen up into the
 * scrollback, at the size `to`. Drawn at the size it was printed at. Nothing here is answered
 * to the process: the caller holds `replaying`.
 */
export function drawEarlier(d: Drawing, earlier: TerminalEarlier, to: TerminalSize): Promise<void> {
  const resize = (size: TerminalSize): void => {
    if (d.term.cols !== size.cols || d.term.rows !== size.rows) d.term.resize(size.cols, size.rows)
  }
  const label = earlier.savedAt === undefined ? '' : terminalHistoryEnd(t('Restored output, saved {time}', { time: new Date(earlier.savedAt).toLocaleString(dateLocale()) }))
  if (earlier.size) resize(earlier.size)
  // Resized as soon as this much is in, before what is written next.
  d.term.write(earlier.text + label, () => resize(to))
  return new Promise((done) => d.term.write(terminalHistoryRoom(to.rows), done))
}

export function drawOutput(id: string, e: Entry, d: Drawing, data: string, again: boolean, size?: TerminalSize, earlier?: TerminalEarlier): void {
  if (again) {
    d.awaitingReplay = false
    d.replaying = true
    d.claudeDraftCancelAt = undefined
    // A hidden view may have opened at xterm's default size. Decode positions and wraps at the PTY's size.
    if (size && (d.term.cols !== size.cols || d.term.rows !== size.rows)) d.term.resize(size.cols, size.rows)
    // Drawn as it started, before it was found running (its output kept on disk): that is in what comes now.
    const { baseY, cursorX, cursorY } = d.term.buffer.active
    if (data && (baseY || cursorX || cursorY)) d.term.reset()
    // What the host does not have goes above what it gives again.
    if (earlier) e.earlier = earlier
    if (data && e.earlier?.text) void drawEarlier(d, e.earlier, size ?? { cols: d.term.cols, rows: d.term.rows })
  } else if (d.awaitingReplay) {
    // Live data sent just before the page parked is also in the replay.
    return
  }
  if (e.vendor !== 'shell' && !e.agentEnded) {
    const read = readAgentEndedMark(e.agentEndedTail ?? '', data)
    if (read.seen) {
      e.agentEnded = true
      // Nothing feeds what it said of itself any more (its context count, its model): it is not kept as if it ran.
      forgetInfo(id)
    }
    e.agentEndedTail = read.seen ? undefined : read.tail
  }
  // Until the agent draws something to read, the terminal's and a shell's own codes as it starts
  // do not count: it reads no keys yet (see drawsText).
  const first = firstMessages.get(id)
  const drawing = !!first && (first.lastOutputAt > 0 || drawsText(data))
  if (drawing) first.lastOutputAt = Date.now()
  d.term.write(data, () => {
    if (e.drawing !== d) return
    if (again) {
      d.replaying = false
      d.replayCompleted = true
      safeFit(d)
      if (d.linesBack) d.term.scrollLines(-d.linesBack)
      d.linesBack = 0
    }
    if (drawing) first.lastOutputAt = Date.now()
    outputAt.set(id, Date.now())
    if (e.vendor === 'claude') readScreenSoon(id, d)
  })
}

/** What Windows gives a program that Ctrl+C or the closing of its console ended, signed or not. */
const INTERRUPTED = 0xc000013a

/** `code` is null for one stopped from the app: the code it ended with then says nothing to the person. */
export function drawExit(d: Drawing, code: number | null): void {
  const said = code === null || code >>> 0 === INTERRUPTED ? t('process stopped') : t('process exited with code {code}', { code })
  d.term.write(`\r\n\x1b[90m[${said}]\x1b[0m\r\n`)
}

/** How long Claude Code's screen is left to settle before its bottom lines are read. */
const SCREEN_SETTLE_MS = 300

/** Claude Code names its permission mode under its input box; read it once the output settles. */
function readScreenSoon(id: string, e: Drawing): void {
  if (e.screenTimer) clearTimeout(e.screenTimer)
  e.screenTimer = setTimeout(() => {
    e.screenTimer = null
    // The mode Claude Code draws under its input box is the one it runs in, either way: the
    // chip shows it. The next start is never looser than chosen (see startLaunchOptions). While
    // the line cannot be read (a dialog over it), the last one read stands.
    const mode = claudePermissionOnScreen(bottomLines(e, 12))
    if (mode) mergeInfo(id, { permission: mode })
  }, SCREEN_SETTLE_MS)
}

export function safeFit(e: Drawing): void {
  if (holdingSizes || !e.opened || replaying(e) || e.host.parentElement === currentPool()) return
  // A terminal behind the chat view is hidden: it keeps its last size, rather than being
  // squeezed to a few columns, which would make the agent draw its screens that narrow.
  if (e.host.offsetParent === null) return
  try {
    e.fit.fit()
  } catch {
    // Fitting fails while the element has no size; the next resize fixes it.
  }
}

/**
 * A terminal drawn here out of sight, that another window shows, takes the size it has there: what it
 * prints is placed and wrapped for that size, and drawn at another, lines go missing. One in sight
 * keeps its own, set again when its window comes to the front.
 */
export function followSize(d: Drawing, size: TerminalSize): void {
  if (d.detached || d.awaitingReplay || (d.host.parentElement !== currentPool() && d.host.offsetParent !== null)) return
  if (d.term.cols === size.cols && d.term.rows === size.rows) return
  d.following = true
  d.term.resize(size.cols, size.rows)
  d.following = false
}

/**
 * While a border is dragged, terminals keep their size: each change would have the agent draw
 * its whole screen again (Claude Code does), many times a second. They fit once it is let go.
 */
let holdingSizes = false
export function holdTerminalSizes(hold: boolean): void {
  holdingSizes = hold
  if (!hold) for (const { drawing } of entries.values()) if (drawing) safeFit(drawing)
}

export function makeDrawing(session: Session, e: Entry): Drawing {
  if (e.drawing) return e.drawing
  const host = document.createElement('div')
  host.className = 'term-host'
  poolElement().appendChild(host)
  const url = (target: string): TerminalLink => ({ kind: 'url', target, sessionId: session.id })
  const look = appearance()
  const term = new Terminal({
    ...(e.released ? { cols: e.released.cols, rows: e.released.rows } : {}),
    fontFamily: look.fontFamily,
    fontSize: look.fontSize,
    lineHeight: look.lineHeight,
    cursorStyle: look.cursor,
    cursorBlink: look.cursorBlink,
    drawBoldTextInBrightColors: look.boldBright,
    scrollback: look.scrollback,
    theme: terminalTheme(),
    minimumContrastRatio: minimumContrast(look),
    // Search marks its matches with decorations.
    allowProposedApi: true,
    // Links a program marks as such (OSC 8), as the web addresses below.
    linkHandler: {
      activate: (e, uri) => openLink(e, url(uri), term),
      hover: (e, uri) => pointAt(host, e, url(uri)),
      leave: () => pointAt(host, null, null),
    },
  })
  const fit = new FitAddon()
  const d: Drawing = {
    term,
    fit,
    host,
    screenTimer: null,
    search: null,
    opened: false,
    awaitingReplay: false,
    replaying: false,
    linesBack: e.released?.linesBack ?? 0,
  }
  term.loadAddon(fit)
  // Web addresses and file paths in the output share the link action menu.
  term.loadAddon(
    new WebLinksAddon((e, uri) => openLink(e, url(uri), term), {
      hover: (e, uri) => pointAt(host, e, url(uri)),
      leave: () => pointAt(host, null, null),
      urlRegex: WEB_ADDRESS,
    }),
  )
  term.registerLinkProvider({ provideLinks: (y, done) => providePathLinks(term, session, host, y, done, () => startedIn.get(session.id) ?? session.cwd) })
  // A program in it (an editor, tmux, an agent's copy command) puts text on the clipboard with OSC
  // 52, unless that is turned off in the settings. It is never let read the clipboard back.
  term.parser.registerOscHandler(52, (data) => {
    if (replaying(d) || !terminalClipboardWrites(settingsSource())) return true
    const text = osc52Text(data)
    if (text !== null) window.oyakata.copyText(text)
    return true
  })
  host.addEventListener('contextmenu', (ev) => {
    ev.preventDefault()
    const at = { x: ev.clientX, y: ev.clientY }
    const hover = hoveredLink()
    if (hover?.sessionId === session.id) {
      showLinkMenu(ev, hover)
    } else {
      window.dispatchEvent(new CustomEvent(TERMINAL_MENU_EVENT, { detail: { sessionId: session.id, ...at } }))
    }
  })
  // Words being put together with an IME are not in the terminal yet; nothing is typed over them.
  host.addEventListener('compositionstart', () => composing.add(session.id))
  host.addEventListener('compositionend', () => composing.delete(session.id))
  // Taken out of its pane with the keyboard in it, it hears no end of them, only that the keyboard left.
  host.addEventListener('focusout', () => {
    if (!host.contains(document.activeElement)) composing.delete(session.id)
  })
  // The key handler holds what is the terminal's own: Shift+Enter in an agent's terminal, and a few keys by platform.
  const platformKey = (e: KeyboardEvent): boolean => {
    if (window.oyakata.platform === 'darwin') {
      if (e.type !== 'keydown' || !settingsSource()?.terminalYenBackslash || composing.has(session.id) || !isTerminalYenKey(e)) return true
      e.preventDefault()
      term.input('\\', true)
      return false
    }
    // Ctrl+C copies while text is selected, as Windows terminals do, and interrupts when none is:
    // the selection goes with the copy, so the next press reaches the program.
    // 67 is C, as the terminal itself reads the key it would send as an interrupt.
    if (window.oyakata.platform !== 'win32' || e.type !== 'keydown' || e.keyCode !== 67 || !e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || !term.hasSelection()) return true
    e.preventDefault()
    window.oyakata.copyText(term.getSelection())
    term.clearSelection()
    return false
  }
  term.attachCustomKeyEventHandler((key) => {
    // An agent's prompt takes Alt+Enter (ESC, then Enter) as a new line, where a plain Enter sends the
    // message and a terminal gives Shift+Enter the same code as Enter. A shell keeps Shift+Enter as it was,
    // and so does the shell an agent leaves open in its pane (the terminal printed that the agent ended).
    // Only the key's press is changed, so the terminal's own Enter is not sent after it.
    if (session.vendor !== 'shell' && !e.agentEnded && isTerminalShiftEnter(key) && !composing.has(session.id)) {
      if (key.type === 'keydown') {
        key.preventDefault()
        term.input('\x1b\r', true)
      }
      return false
    }
    return platformKey(key)
  })
  const mutedReplies = muteReplayReplies(term, () => replaying(d))
  // Prefer the live prompt: editing and history can change its contents without typing text.
  // Until the terminal echoes the last edit, even a readable prompt can still show the old line.
  // History and bracketed paste can replace the line. Until a redraw confirms it is empty,
  // treat an unknown length as a submission, even after a deletion.
  const draftLength = () => (e.typedLength === undefined ? 0 : e.typedLength)
  term.onKey(({ key, domEvent }) => {
    if (key !== '\r' || domEvent.isComposing || composing.has(session.id) || replaying(d) || e.status === 'needs-approval') return
    const lines = screenLines(session.id, 40, { currentScreen: true })
    if (selectorOpen(lines)) return
    let empty: boolean | null = null
    const redrawn = (outputAt.get(session.id) ?? 0) > (lastInputAt.get(session.id) ?? 0)
    if (redrawn && (e.vendor === 'claude' || e.vendor === 'codex')) {
      const text = screenLines(session.id, 40, { currentScreen: true, withoutDim: true })
      empty = e.vendor === 'codex' ? codexInputEmpty(text, lines)
        : claudeInputEmpty(text, !e.claudeDraftEdited && claudeCursorAtPromptStart(d))
    }
    if (empty === false || (empty === null && draftLength() !== 0)) window.oyakata.notePrompt(session.id, 'terminal')
  })
  term.onData((data) => {
    if (!mutedReplies && d.replaying) return
    // Forward terminal-generated focus reports without treating them as input.
    if (FOCUS_REPORT.test(data)) return void window.oyakata.write(session.id, data)
    const typed = draftLength()
    if (data === '\r' || data === '\x03' || data === '\x1b' || data === '\x15') e.typedLength = 0
    else if (!replaying(d) && e.status !== 'needs-approval' && typed !== null) {
      if (/^\x1b(?:\[|O)[AB]$/.test(data) || data.startsWith('\x1b[200~')) e.typedLength = null
      else if (data === '\x7f' || data === '\b' || data === '\x1b[3~') e.typedLength = Math.max(0, typed - 1)
      else if (isTextKey(data) && (typed || data.trim())) e.typedLength = typed + [...data].length
    }
    forwardKeys(session.id, data, e.vendor === 'claude' && isTextKey(data) && sendLeftoverMailFirst(session.id))
    const at = Date.now()
    const previousInputAt = lastInputAt.get(session.id) ?? 0
    lastInputAt.set(session.id, at)
    typedAfterMail.set(session.id, ((typedAfterMail.get(session.id) ?? '') + data).slice(-4000))
    if (e.vendor === 'claude') {
      d.claudeDraftCancelAt = undefined
      const deleteChar = data === '\x7f' || data === '\x08' || data === '\x1b[3~'
      if ((data === '\x03' || deleteChar) && e.claudeDraftEdited && (e.status === 'waiting' || e.status === 'quiet') && !composing.has(session.id)) {
        const lines = screenLines(session.id, 40, { currentScreen: true })
        const draft = claudeInputTyped(lines)
        // A deletion can leave a real draft that looks like the example. Only the last visible
        // character can turn one deletion into a fresh hint, and it must have drawn since typing.
        const lastChar = deleteChar && draft && [...draft].length === 1 && (outputAt.get(session.id) ?? 0) >= previousInputAt
        if (draft && (data === '\x03' || lastChar) && !selectorOpen(lines)) d.claudeDraftCancelAt = at
      }
      if (data === '\r') e.claudeEnterPending = true
      else if ((!e.claudeDraftEdited || e.claudeEnterPending) && e.status !== 'needs-approval') {
        const key = data.codePointAt(0) ?? 0
        const mayEdit = (key >= 32 && key !== 127) || data.startsWith('\x1b[200~') || data === '\x1b[A' || data === '\x1b[B'
        if (mayEdit && claudeInputTyped(screenLines(session.id, 40, { currentScreen: true })) !== null) {
          e.claudeDraftEdited = true
          e.claudeEnterPending = undefined
        }
      }
    }
    // A lone Escape or Ctrl+C declines a prompt or interrupts the turn (its status follows where
    // its process runs, which sees the same keys): a prompt open in the chat goes.
    if (data === '\x1b' || data === '\x03') window.oyakata.releaseApprovals(session.id)
  })
  term.onWriteParsed(() => screenChanged(session.id))
  const selectionMoved = () => selectionListeners.get(session.id)?.forEach((listener) => listener())
  term.onSelectionChange(selectionMoved)
  term.onScroll(selectionMoved)
  term.onResize(({ cols, rows }) => {
    if (!replaying(d) && !d.following) window.oyakata.resize(session.id, cols, rows)
    screenChanged(session.id)
  })
  // Files dropped on the terminal, or pasted into it, go in as their paths (an image on the
  // clipboard is saved first), as terminals do; nothing is sent.
  const typeFiles = (files: File[]) => {
    if (!files.length) return
    void droppedFiles(files).then((list) => pasteFiles(session.id, session.vendor, list))
  }
  host.addEventListener('dragover', (ev) => {
    if (!ev.dataTransfer?.types.includes('Files')) return
    ev.preventDefault()
    ev.dataTransfer.dropEffect = 'copy'
  })
  host.addEventListener('drop', (ev) => {
    // A file of the app's file list is the pane's to write in (see pane.tsx).
    if (draggedFromList()) return
    if (!ev.dataTransfer?.types.includes('Files')) return
    ev.preventDefault()
    typeFiles(Array.from(ev.dataTransfer.files))
  })
  host.addEventListener(
    'paste',
    (ev) => {
      const files = Array.from(ev.clipboardData?.files ?? [])
      if (!files.length) return
      ev.preventDefault()
      ev.stopPropagation()
      typeFiles(files)
    },
    true,
  )
  e.drawing = d
  return d
}

/** Opens a session's terminal in its element, once. */
export function openTerminal(e: Drawing): void {
  if (e.opened) return
  e.term.open(e.host)
  e.opened = true
  // Marked on its element, for a check that the changes still fit the xterm the app ships.
  e.host.dataset.quietSelection = quietSelectionRedraws(e.term) ? 'on' : 'off'
  e.host.dataset.contrastFit = fitContrast(e.term) ? 'on' : 'off'
}

