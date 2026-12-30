// Slot-and-pool terminals.
//
// Panes borrow a session's terminal view. Hidden views are parked briefly for
// a quick switch back, then released. The process and its recent output stay
// in the session host, so a later view can replay the output.

import type { TerminalLink } from './chatTerminal'
import {
  type KeyStep, type ChatAttachment, type TurnSource,
  selectorOpen,
  continuesAfterRestart,
  codexModelSwitchMenu,
  type CodexModelSwitchMenu,
  signedInShown,
  onlyRan,
  type Session,
} from '@oyakata/core'
import { t } from './i18n'
import type { WhileOpening } from '../../shared/api'
import { noteSignIn, signInStateOf } from './signIn'
import { forgetUsageLimit } from './usageLimit'
import { keptSessions } from './sentCards'

import { entries, inputFreeAt, lastInputAt, composing, firstMessages, held, looksAfter, settingsSource } from './terminalState'
import { sendWhenReady } from './terminalFirstMessage'
import { typeMail, mailNotTypedWhy, mailNotNow } from './terminalMail'
import { pasteWithoutSending, sendMessage as sendToAgent, SUBMIT_AFTER_MS } from './terminalSend'
import { childrenOf, infoOf } from './terminalStores'
import { applyAppearance, type Appearance } from './terminalAppearance'
import { bottomLines, replaying, screenLines } from './terminalScreen'
import { safeFit } from './terminalDrawing'

// What other files use of these lives with their owners now; the pool stays the one place they import from.
export { childrenOf, childrenVersion, onChildren, infoOf, onInfo, noteStoppedSkipping, stoppedForSkipping } from './terminalStores'
export { LINK_MENU_EVENT, PREVIEW_HTML_LINK_EVENT, type TerminalLink, openWebLink, openTerminalLink } from './terminalLinks'
export { clearSearch, onSearchResults, type FindOptions } from './terminalFind'
export { screenLines } from './terminalScreen'
export { typedPath, pasteWithoutSending, pasteDraft } from './terminalSend'
export function sendMessage(id: string, text: string, vendor = '', attachments: readonly ChatAttachment[] = [], source: TurnSource = 'composer', whileOpening?: WhileOpening) {
  return sendToAgent(id, text, vendor, attachments, source, undefined, undefined, false, whileOpening)
}
export { statusOf, onStatus, limitResetOf, shownStatusOf, useQuietMinutes, useShownStatus, useTurnEnds } from './terminalStatus'
export { noteShownSessions } from './terminalGoOn'
export { onScreenChange, holdTerminalSizes, TERMINAL_MENU_EVENT } from './terminalDrawing'
export { sendWhenReady } from './terminalFirstMessage'
export { typeMail, mailNotTypedWhy, mailNotNow } from './terminalMail'
export { looksAfter, inputWithin } from './terminalState'
export type { Appearance } from './terminalAppearance'
import { dispose, terminalInWindow } from './terminalLifecycle'
export { approvalAnswered, askCodexSideQuestion, cancelCodexSideQuestion, exitError, refusedForMissingFolder, attach, canOpenTerminalWindow, openTerminalWindow, terminalInWindow, canResetTerminal, resetTerminal, startHidden, startToSend, sendForPhone, startInTurn, startAgainAfterHostRestart, prepareCommandShell, onSetupDone, runSetup, askSetup, allowSetup, holdForSetup, setSetupLook, retrySetup, startWithoutSetup, detach, showSession, restart, restartAfterTurn, continueInChat, onStartOptions, onModelFlagged, onVendorSession, onCleared, dispose, linkTrustSaved, setFolderTrustSaver, forgetTrustedOn, setAddedFolderSaver, folderTrusted, addFolder, removeFolder, giveChangedFolders, needsFolderTrust, trustFolderAndStart, trustFolderHere } from './terminalLifecycle'

/** Applies the theme, text, lines kept and cursor to every terminal, shown or parked. */
export function setAppearance(next: Appearance): void {
  applyAppearance(next, safeFit)
}



export function fitSession(sessionId: string): void {
  const e = entries.get(sessionId)?.drawing
  if (e) safeFit(e)
}

export function focusSession(sessionId: string): void {
  entries.get(sessionId)?.drawing?.term.focus()
}

/** Whether `target` is in a shell's terminal that shows a full-screen program (vim, less), which takes the function keys itself. */
export function shellRunsFullScreen(target: EventTarget | null): boolean {
  if (!(target instanceof Element) || !target.closest('.xterm')) return false
  for (const e of entries.values()) {
    const term = e.drawing?.term
    if (term?.element?.contains(target)) return e.vendor === 'shell' && term.buffer.active.type === 'alternate'
  }
  return false
}

export function selectTerminalOutput(sessionId: string): void {
  const term = entries.get(sessionId)?.drawing?.term
  term?.selectAll()
  term?.focus()
}

export function jumpToTerminalLatest(sessionId: string): void {
  const term = entries.get(sessionId)?.drawing?.term
  term?.scrollToBottom()
  term?.focus()
}

/** Copies only a bounded amount of plain text from the terminal the user clicked. */
export function copyRecentOutput(sessionId: string): void {
  const text = screenLines(sessionId, 200).join('\n').slice(-16_000).replace(/^[\uDC00-\uDFFF]/u, '')
  if (text) window.oyakata.copyText(text)
}

/**
 * Types one of the agent's own commands asked from another session (its /compact), if it is at
 * rest at its prompt now, as typeMail: in a terminal as the agent's command (one paste, one Enter,
 * never pressed again); in a chat, sent as the chat's /compact is.
 */
export function typeAgentCommand(sessionId: string, command: string, vendor: string): boolean | Promise<boolean> {
  if (mailNotNow(sessionId, vendor)) return false
  // Enter is held back only if someone starts typing there meanwhile (the command is in the box by then).
  return entries.get(sessionId)?.stream ? sendMessage(sessionId, command, vendor, [], 'mail', 'refuse') : sendCommand(sessionId, command, () => true)
}

/** How long a sign-in is waited for, its screen looked at, before it is let be. */
const SIGN_IN_WATCH_MS = 10 * 60_000

/** Waits for a terminal to say the sign-in went through, for a session that needs it. */
function watchSignIn(session: Session, terminalId: string): void {
  noteSignIn(session, 'signing-in')
  const shown = () => signedInShown(screenLines(terminalId))
  const before = shown()
  const until = Date.now() + SIGN_IN_WATCH_MS
  const timer = setInterval(() => {
    if (signInStateOf(session.id) !== 'signing-in' || Date.now() > until) return clearInterval(timer)
    if (shown() <= before) return
    clearInterval(timer)
    noteSignIn(session, 'signed-in')
  }, 1000)
}

/** How long a new shell is waited for before a command is no longer typed into it. */
const TYPE_WAIT_MS = 30_000
/** How long a new shell's screen stays the same before it is taken to be at its prompt. */
const PROMPT_STILL_MS = 600

/** The prompt a command was typed at with typeWhenReady, by session. */
const promptAt = new Map<string, string>()
const lastLine = (sessionId: string): string => screenLines(sessionId).findLast((line) => line.trim())?.trim() ?? ''

/**
 * Whether the shell typed into with typeWhenReady shows the same prompt again with nothing after it,
 * so nothing runs in it. A prompt that changes (one with the time in it) is not recognized: false.
 */
export function backAtPrompt(sessionId: string): boolean {
  const prompt = promptAt.get(sessionId)
  return !!prompt && entries.get(sessionId)?.status !== 'exited' && lastLine(sessionId) === prompt
}

/** Types a command at a new shell's prompt and leaves it there: the person presses Enter. */
export function typeWhenReady(sessionId: string, command: string): void {
  const since = Date.now()
  let seen = ''
  let seenSince = 0
  const timer = setInterval(() => {
    if (Date.now() - since > TYPE_WAIT_MS || entries.get(sessionId)?.status === 'exited') return clearInterval(timer)
    const screen = screenLines(sessionId).join('\n')
    if (!screen.trim()) return
    if (screen !== seen) {
      seen = screen
      seenSince = Date.now()
      return
    }
    if (Date.now() - seenSince < PROMPT_STILL_MS) return
    const prompt = lastLine(sessionId)
    if (!pasteWithoutSending(sessionId, command)) return
    promptAt.set(sessionId, prompt)
    clearInterval(timer)
  }, 100)
}

/** Starts the agent's sign-in in its own terminal, with its own command. */
export function signInHere(session: Session): void {
  watchSignIn(session, session.id)
  // A screen already open there (the sign-in's own, say) would take the command's Enter as its answer.
  if (!selectorOpen(screenLines(session.id))) sendCommand(session.id, '/login')
}

/** The shells opened beside a chat to sign in from it, by that chat: what was typed in each. */
const signInShells = new Map<string, { shellId: string; line: string }[]>()

/**
 * Of the shells opened to sign in from this chat, those with nothing more to show: still at the
 * prompt the sign-in came back to, with nothing else run. Asked once: any other stays for good.
 */
export function takeDoneSignInShells(sessionId: string): string[] {
  const opened = signInShells.get(sessionId) ?? []
  signInShells.delete(sessionId)
  return opened
    .filter(({ shellId, line }) => entries.get(shellId)?.status !== 'exited' && !terminalInWindow(shellId) && onlyRan(screenLines(shellId, 500), line))
    .map((o) => o.shellId)
}

/** Starts the agent's sign-in, `line`, in a shell beside it (for a chat with no terminal). */
export function signInBeside(session: Session, shellId: string, line: string): void {
  watchSignIn(session, shellId)
  signInShells.set(session.id, [...(signInShells.get(session.id) ?? []), { shellId, line }])
  sendWhenReady(shellId, line)
}

/**
 * Asks a session to go on, from a bar's button. Words waiting in its terminal's box would be sent
 * along with the asking, and a menu open there would take it: nothing is sent then, and the
 * terminal takes the keys, for the person to see what is in the way.
 */
export function askToGoOn(session: Session): boolean {
  const why = mailNotNow(session.id, session.vendor)
  if (why === 'draft' || why === 'composing' || why === 'typing' || why === 'menu') {
    focusSession(session.id)
    return false
  }
  sendMessage(session.id, t('Please continue from where you left off.'), session.vendor)
  return true
}

/** Asks a session whose turn failed on the sign-in to go on. False when it was not asked. */
export function continueAfterSignIn(session: Session): boolean {
  if (!askToGoOn(session)) return false
  noteSignIn(session, 'tried-again')
  return true
}

/**
 * Types one of the agent's own commands (such as `/rename …`): one paste and one Enter,
 * never pressed again. A command that runs in the agent starts no turn, so the status
 * would not show it was taken, and a second Enter could send what someone types next.
 */
export function sendCommand(sessionId: string, command: string, stillOk?: () => boolean): boolean {
  const e = entries.get(sessionId)
  const d = e?.drawing
  if (!e || !d?.opened || replaying(d) || e.status === 'not-started' || e.status === 'exited') return false
  d.term.paste(command)
  const pastedAt = Date.now()
  inputFreeAt.set(sessionId, pastedAt + 2 * SUBMIT_AFTER_MS)
  setTimeout(() => {
    if (e.drawing !== d) return
    // Looked at again before Enter (when asked): someone may have started typing meanwhile,
    // and Enter would send their words with the command. The command is then left in the box.
    if (stillOk && ((lastInputAt.get(sessionId) ?? 0) > pastedAt || composing.has(sessionId) || !stillOk())) return
    d.term.input('\r', true)
  }, SUBMIT_AFTER_MS)
  return true
}

/** Esc in the agent's terminal: interrupts its turn or declines a prompt. */
export function sendEscape(sessionId: string): void {
  const e = entries.get(sessionId)
  // Stopped by the person: what was set to go on by itself later is not.
  if (e?.stream) {
    forgetUsageLimit(sessionId)
    void window.oyakata.streamInterrupt(sessionId)
  }
  else if (e?.drawing && !replaying(e.drawing)) e.drawing.term.input('\x1b', true)
}

/** Time between the steps of an answer, so the agent's selector takes each before the next. */
const KEY_STEP_MS = 250

/**
 * Answers an agent's selector (a question, a plan approval) by pressing the keys a person
 * would, a moment apart. False when the session's terminal is not running.
 */
export function typeKeys(sessionId: string, steps: readonly KeyStep[]): boolean {
  const e = entries.get(sessionId)
  const d = e?.drawing
  if (!e || !d?.opened || replaying(d) || e.status === 'not-started' || e.status === 'exited') return false
  inputFreeAt.set(sessionId, Math.max(inputFreeAt.get(sessionId) ?? 0, Date.now() + steps.length * KEY_STEP_MS))
  steps.forEach((step, i) =>
    setTimeout(() => {
      if (e.drawing !== d) return
      if ('raw' in step) d.term.input(step.raw, true)
      else d.term.paste(step.text)
    }, i * KEY_STEP_MS),
  )
  return true
}

/** The screen check and the single key must happen together, since the picker can disappear. */
export function chooseCodexModel(sessionId: string, menu: CodexModelSwitchMenu, number: number): boolean {
  const e = entries.get(sessionId)
  const d = e?.drawing
  if (e?.vendor !== 'codex' || !d?.opened || replaying(d) || e.status === 'not-started' || e.status === 'exited' || e.status === 'needs-approval') return false
  const now = Date.now()
  if ((inputFreeAt.get(sessionId) ?? 0) > now || composing.has(sessionId)) return false
  const current = codexModelSwitchMenu(screenLines(sessionId, 40, { currentScreen: true }))
  if (!current?.options.some((option) => option.number === number) || JSON.stringify(current) !== JSON.stringify(menu)) return false
  inputFreeAt.set(sessionId, now + KEY_STEP_MS)
  d.term.input(String(number), true)
  return true
}


export { setSessionsSource, setSettingsSource, setVendorSessionIdSource } from './terminalState'


/**
 * Puts sessions to sleep (their workbench's): each one's process is stopped, wherever it runs (in a
 * window, or in the session host unshown), and its terminal let go of, to free memory and CPU. Its
 * conversation is kept: woken, it is continued.
 */
export function sleepSessions(sessionIds: readonly string[]): void {
  for (const id of sessionIds) dispose(id)
}

/** As dispose, once its process has ended: its folder is no longer in use (to delete it). */
export async function disposeWhenStopped(sessionId: string): Promise<void> {
  await window.oyakata.stopProcess(sessionId)
  dispose(sessionId)
}


/**
 * The sessions whose agent says (by its hooks) that it is working, waiting on the user's answer,
 * or working in the background: quitting would cut them off. An estimate from the terminal's
 * output does not count.
 */
export function workingByHooks(): string[] {
  return [...entries].flatMap(([id, e]) => (e.statusSource === 'hooks' && (e.status === 'working' || e.status === 'needs-approval' || e.status === 'background') ? [id] : []))
}

/**
 * Before restarting to update: asks, as before quitting, unless the sessions run on through it
 * (their host stays while the new version is installed). True to go on.
 */
export async function agreeToRestartForUpdate(): Promise<boolean> {
  return (await window.oyakata.updateKeepsSessions().catch(() => false)) || agreeToStopWork('update')
}

/**
 * Before the app quits (or restarts to update), which stops
 * every agent: asks once when some are working. True to go on.
 */
export function agreeToStopWork(why: 'quit' | 'update' = 'quit', running: readonly string[] = []): boolean {
  const working = new Set([...workingByHooks(), ...running])
  const n = working.size
  if (!n) return true
  // What was handed to an agent that has not read it goes with it (see sentBefore.ts).
  const confirm = (question: string) => window.confirm(keptSessions().some((id) => working.has(id)) ? `${question}\n\n${t('Messages not read yet are not sent again. You can put them back in the box.')}` : question)
  // Linux: a shell running a command, or an agent read by its activity, is not asked to go on.
  // Nor is any when the person has turned that off.
  const goesOn = continuesAfterRestart(settingsSource())
  if (why === 'quit' && (running.length || !goesOn)) return confirm(n === 1 ? t('1 session is working or running a command. Quit anyway? It stops now.') : t('{n} sessions are working or running a command. Quit anyway? They stop now.', { n }))
  if (why === 'update' && !goesOn) return confirm(n === 1 ? t('1 session is working. Restart to update anyway? It stops now.') : t('{n} sessions are working. Restart to update anyway? They stop now.', { n }))
  if (why === 'update') return confirm(n === 1 ? t('1 session is working. Restart to update anyway? It stops now, and is asked to go on once Oyakata is back.') : t('{n} sessions are working. Restart to update anyway? They stop now, and are asked to go on once Oyakata is back.', { n }))
  return confirm(n === 1 ? t('1 session is working. Quit anyway? It stops now, and is asked to go on when Oyakata starts again.') : t('{n} sessions are working. Quit anyway? They stop now, and are asked to go on when Oyakata starts again.', { n }))
}

/**
 * Whether a session's agent may be in the middle of something. Hooks say so exactly; without
 * them (the activity estimate) a running agent may be working while it reads as quiet.
 */
export function mayBeWorking(sessionId: string): boolean {
  const e = entries.get(sessionId)
  if (!e) return false
  if (e.status === 'working' || e.status === 'needs-approval') return true
  return e.statusSource === 'activity' && (e.status === 'running' || e.status === 'quiet')
}

export function composingIn(sessionId: string): boolean {
  return composing.has(sessionId)
}

/** Whether a message waits to be sent once the agent is ready (see sendWhenReady). */
export function messagePending(sessionId: string): boolean {
  return firstMessages.has(sessionId)
}

/** Whether a session is on its way up here: being started, or its terminal running with nothing drawn yet. */
export function comingUp(sessionId: string): boolean {
  const e = entries.get(sessionId)
  if (!e || e.starting) return !!e
  return !e.stream && e.status !== 'not-started' && e.status !== 'exited' && !!e.drawing?.opened && !bottomLines(e.drawing, 1).length
}

/** Whether this window has a view ready to use, shown or in the hidden pool. */
export function drawsHere(sessionId: string): boolean {
  const d = entries.get(sessionId)?.drawing
  return !!d?.opened && !replaying(d)
}

/** Finds the next (1) or previous (-1) match in a session's terminal, marking them all. False when there is none. */
export { findMatch as find } from './terminalFind'

