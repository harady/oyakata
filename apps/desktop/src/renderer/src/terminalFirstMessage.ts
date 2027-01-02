import { chatPastes, claudeInputEmpty, codexInputEmpty, selectorOpen, type ChatAttachment, type TurnSource } from '@oyakata/core'
import { t } from './i18n'
import { firstMessageDone, firstMessageNotSent, firstMessageWaiting } from './firstMessages'
import { addToChatDraft } from './chatDraft'
import { keepFirstMessage, layFirstAside } from './heldMessages'
import { entries, firstMessages, lastInputAt, mailHolds, hostRestarting, isHeld, inputWithin, outputAt, sessionsSource, untrusted } from './terminalState'
import type { Entry, FirstMessage } from './terminalTypes'
import { replaying, screenLines } from './terminalScreen'
import { hostSlow } from './hostSlow'
import { machineOf, sendMessage } from './terminalSend'
import { sleptThrough } from '../../shared/awakeTimer'

/** The agent counts as ready for its first message once its screen has been still this long. */
export const READY_AFTER_QUIET_MS = 1500
/** Once Claude Code's empty input box is on screen, the screen need be still only this long. */
export const PROMPT_SETTLE_MS = 300
/** Give up on a first message if the agent is not ready by then. */
export const FIRST_MESSAGE_TIMEOUT_MS = 90_000
/** The lines this writes into a terminal itself, in the language shown. */
const ownLines = () => new Set([`[${t('Oyakata sends the first message once this is answered')}]`, `[${t('Oyakata did not send the first message: the session was typed in after the question was answered')}]`])

/**
 * Whether a session ended and will take no message. One started again still says exited until
 * its new process says otherwise (it is starting), and one whose folder the person is asked to
 * trust has only not started yet.
 */
function endedForGood(sessionId: string, e: Entry | undefined): boolean {
  return e?.status === 'exited' && !(e.starting || untrusted.has(sessionId))
}

/** Whether a session waits for the session host, which takes long to start. */
const waitsForHost = (sessionId: string, e: Entry | undefined): boolean => hostSlow() && (e?.starting ?? true) && !machineOf(sessionId)

/**
 * When a terminal taken up as it ran was last drawn, while its screen shows that its agent waits for
 * the person: at its input box, or with a selector open (what is done then is up to sendWhenReady:
 * neither words in the box nor a selector are written over). Such an agent may print nothing more
 * until it is given something. 0 for any other screen, such as one still starting: its keeping still
 * tells nothing, and it is ready only once it prints, as every terminal is.
 */
function drawnAt(sessionId: string, e: Entry): number {
  // Claude Code shows its box while it works too.
  if (e.status === 'needs-approval' || e.status === 'working') return 0
  const text = screenLines(sessionId, 40, { currentScreen: true, withoutDim: true })
  const drawn = screenLines(sessionId, 40, { currentScreen: true })
  const waits = selectorOpen(drawn) ||
    (e.vendor === 'claude' && claudeInputEmpty(text) !== null) ||
    (e.vendor === 'codex' && codexInputEmpty(text, drawn) === true)
  return waits ? (outputAt.get(sessionId) ?? 0) : 0
}

/**
 * The session host was restarted, and this session is not started again for it (its Restart was pressed
 * meanwhile, say): its first message waits for that no more. It goes to the agent that runs, which may have
 * drawn all it does by now, or is told as not sent where none does.
 */
export function hostRestartOver(sessionId: string): void {
  if (!hostRestarting.delete(sessionId)) return
  const e = entries.get(sessionId)
  const first = firstMessages.get(sessionId)
  if (first && e && !e.starting && e.status !== 'exited' && e.status !== 'not-started') first.takenUp = true
}

/**
 * Sends a session's first message (a handoff brief, or what was written on the New session
 * page, with its attached files) once its agent has started and drawn its prompt: the
 * terminal has printed something and then stayed still for a moment. With `turnCome`, only once
 * that also says so (asked each time it is ready), however long that takes; not at all on 'never'.
 *
 * A look that comes late (sleptThrough: the computer slept, or the window has been hidden long
 * enough for its timers to come only once a minute) does not count the time it was late towards
 * giving up. It changes nothing else: told apart or not, a sleep and a hidden window both still
 * send the message once the agent is ready.
 *
 * `mostMs`: given up after this long whatever it waits for (a folder to trust, a sign-in): someone
 * away from the computer is told that it did not go, and it must not go after that.
 *
 * One of the person's or of an agent's that nobody hears the end of is kept beyond this page until
 * it goes (keepFirstMessage). `left`: it is one a page before this one kept, sent as it would have
 * been, or, with 'box', only put in the agent's box, once that is empty and the agent at rest.
 * Its session put away meanwhile (its workbench sleeps, say), it is laid aside until that is taken up
 * again (see giveFirstBack).
 */
export function sendWhenReady(
  sessionId: string,
  text: string,
  onDone?: (sent: boolean) => void,
  files: { vendor: string; attachments: readonly ChatAttachment[]; source?: TurnSource } = { vendor: '', attachments: [] },
  turnCome?: () => boolean | 'never',
  mostMs = Infinity,
  left?: 'send' | 'box',
): void {
  const giveUpAt = Date.now() + mostMs
  let told = ''
  const why = (w: string) => { if (turnCome && w !== told) { told = w; console.log('GOON why ' + w) } }
  why('waits, stream=' + !!entries.get(sessionId)?.stream)
  // Whoever is told by then whether it went is told only once a chat has opened its conversation and taken it.
  const whileOpening = () => (mostMs === Infinity ? undefined : Math.max(0, giveUpAt - Date.now()))
  const kept = !onDone && !turnCome && (files.source === 'composer' || files.source === 'session-new')
  if (kept) {
    keepFirstMessage(sessionId, { text, vendor: files.vendor, ...(files.attachments.length ? { attachments: files.attachments } : {}) })
    // Put in the box for the person to send: so it is for a page after this one too.
    if (left === 'box') layFirstAside(sessionId)
  }
  const old = firstMessages.get(sessionId)
  if (old) clearInterval(old.timer)
  // The stream mode takes a message as soon as its process runs: there is no screen to wait for.
  if (entries.get(sessionId)?.stream) {
    // Shown at once in the chat, waiting, until the conversation has it (see chat.tsx).
    firstMessageWaiting(sessionId, { text, files: files.attachments.length })
    let since = Date.now()
    let tick = since
    const timer = setInterval(() => {
      const e = entries.get(sessionId)
      if (kept && !e) {
        clearInterval(timer)
        layFirstAside(sessionId)
        return firstMessageDone(sessionId)
      }
      const now = Date.now()
      // Its agent ends with the session host, and starts again on the new one: it waits for that.
      if (!turnCome && hostRestarting.has(sessionId)) {
        since = tick = now
        return
      }
      const running = !!e && e.status !== 'not-started' && e.status !== 'exited' && (!turnCome || turnCome() === true)
      // Time this look came late does not count (see above).
      if (sleptThrough(now - tick)) since += now - tick
      tick = now
      // Waiting for its worktree's setup, for the person to trust its folder, or for a session host
      // slow to start: the time to get ready has not begun.
      if (isHeld(sessionId) || (e && untrusted.has(sessionId)) || waitsForHost(sessionId, e)) since = now
      if (!running && now - since < FIRST_MESSAGE_TIMEOUT_MS && now < giveUpAt && !endedForGood(sessionId, e)) return
      clearInterval(timer)
      keepFirstMessage(sessionId, null)
      firstMessageDone(sessionId)
      void Promise.resolve(running && sendMessage(sessionId, text, files.vendor, files.attachments, files.source, undefined, undefined, false, whileOpening())).then((sent) => onDone?.(sent))
    }, 100)
    return
  }
  let tick = Date.now()
  // One just started may have no pane yet to make its entry.
  let seen = left === 'box'
  const m: FirstMessage = {
    text,
    vendor: files.vendor,
    attachments: files.attachments,
    waitsForTurn: !!turnCome,
    toBox: left === 'box',
    // What a session taken up again has drawn may be all it draws until it is answered.
    lastOutputAt: left === 'send' ? outputAt.get(sessionId) ?? 0 : 0,
    since: tick,
    timer: setInterval(() => {
      const e = entries.get(sessionId)
      if (e) seen = true
      else if (kept && seen) {
        clearInterval(m.timer)
        firstMessages.delete(sessionId)
        layFirstAside(sessionId)
        return firstMessageDone(sessionId)
      }
      const d = e?.drawing
      const now = Date.now()
      // Its agent ends with the session host, and starts again on the new one: ready only once that draws.
      if (!turnCome && hostRestarting.has(sessionId)) {
        m.since = tick = now
        m.lastOutputAt = 0
        m.toldWaiting = m.takenUp = m.selectorClosedAt = undefined
        return
      }
      // Time this look came late does not count (see above).
      if (sleptThrough(now - tick)) m.since += now - tick
      tick = now
      const finish = (send: false | (() => boolean | Promise<boolean>)) => {
        clearInterval(m.timer)
        // Before it goes: whatever happens then, it is not sent twice.
        keepFirstMessage(sessionId, null)
        const sent = send && send()
        firstMessages.delete(sessionId)
        // The chat shows it as waiting until the conversation has it (see chat.tsx).
        firstMessageDone(sessionId)
        void Promise.resolve(sent).then((went) => {
          // Its images were not taken in, and no one waits to hear: it goes back to the chat's box.
          if (send && !went && !onDone && m.attachments.length && sessionsSource().find((s) => s.id === sessionId)?.view === 'chat') {
            addToChatDraft(sessionId, chatPastes(m.vendor, m.text, m.attachments).join('\n'))
            firstMessageNotSent(sessionId, m.text)
          }
          onDone?.(went)
        })
      }
      // Waiting for its worktree's setup, for the person to trust its folder, or for a session host
      // slow to start: the time to get ready has not begun.
      // A go-on for a tab not shown yet likewise: nothing is drawn there to be ready, so it is not
      // given up, and counts from when the tab is shown.
      if (isHeld(sessionId) || (e && untrusted.has(sessionId)) || waitsForHost(sessionId, e) || (turnCome && !d?.opened)) m.since = now
      if (m.toBox) {
        // Nobody waits for it: it is never given up while its session is here, and says nothing.
        // It may have drawn all it does before this began; a shell still starting it has not come to rest.
        if (!e || !d?.opened || replaying(d) || now - Math.max(m.lastOutputAt, outputAt.get(sessionId) ?? 0) < READY_AFTER_QUIET_MS) return
        if (!['waiting', 'quiet', ...(m.lastOutputAt ? ['running'] : [])].includes(e.status) || inputWithin(sessionId, READY_AFTER_QUIET_MS) || mailHolds.has(sessionId)) return
        const screen = screenLines(sessionId)
        if (!screen.some((line) => line.trim()) || selectorOpen(screen)) return
        if (e.vendor === 'claude' && claudeInputEmpty(screenLines(sessionId, 40, { withoutDim: true })) === false) return
        return finish(() => sendMessage(sessionId, m.text, m.vendor, m.attachments, files.source, undefined, undefined, true))
      }
      if (now - m.since > FIRST_MESSAGE_TIMEOUT_MS || now > giveUpAt || endedForGood(sessionId, e)) {
        d?.term.write(`\r\n\x1b[33m[${t('Oyakata could not send the first message: the agent did not get ready. Once it is ready, type the message here')}]\x1b[0m\r\n`)
        finish(false)
        return
      }
      // A session started a moment ago is known to run in the stream mode only once its pane has
      // made its entry: then it takes the message as soon as it runs, with no screen to wait for.
      if (e?.stream) {
        if (e.status !== 'not-started' && e.status !== 'exited' && (!turnCome || turnCome() === true)) finish(() => sendMessage(sessionId, m.text, m.vendor, m.attachments, files.source, undefined, undefined, false, whileOpening()))
        return
      }
      if (!e || !d?.opened || replaying(d) || e.status === 'not-started') return why('no screen yet: entry=' + !!e + ' opened=' + !!d?.opened + ' replaying=' + (!!d && replaying(d)) + ' status=' + e?.status)
      const lastOutputAt = m.lastOutputAt || (m.takenUp ? drawnAt(sessionId, e) : 0)
      if (!lastOutputAt) return why('nothing printed yet, takenUp=' + m.takenUp + ' status=' + e.status)
      // The terminal's own start-up output (before the shell has started the agent, which can
      // take seconds) leaves the screen blank: nothing is ready until something is drawn.
      // Oyakata's own lines in it are not the agent's: a screen with nothing else is blank too. (The
      // terminal can draw the agent's screen anew around them, leaving a moment where only they show.)
      const own = ownLines()
      const agentScreen = screenLines(sessionId).filter((line) => !own.has(line.trim()))
      if (!agentScreen.some((line) => line.trim())) return why('screen blank')
      // Claude Code's empty input box on screen: it takes the message after a short settle. Its
      // footer and status line go on changing for seconds after it has drawn the box, so waiting
      // for the screen to be still kept the message back that long. Anything else on screen (a
      // question, a dialog, something typed in) waits for the screen to be still, as before.
      const quiet = e.vendor === 'claude' && claudeInputEmpty(screenLines(sessionId, 40, { withoutDim: true })) === true ? PROMPT_SETTLE_MS : READY_AFTER_QUIET_MS
      // A selector of the agent's own (trusting the folder, a menu) would take the message as
      // its answer: it waits until the person has answered it, however long that takes (the
      // clock stops meanwhile), and the terminal says so once. Looked at on every round, so
      // the moment it closes is known.
      if (m.toldWaiting || now - lastOutputAt >= quiet) {
        if (selectorOpen(agentScreen)) {
          m.since = now
          m.selectorClosedAt = undefined
          why('a selector is open: ' + JSON.stringify(agentScreen.slice(-8)))
          if (!m.toldWaiting) {
            m.toldWaiting = true
            d.term.write(`\r\n\x1b[33m[${t('Oyakata sends the first message once this is answered')}]\x1b[0m\r\n`)
          }
          return
        }
        // Seen closed on two rounds in a row: a screen read once as closed may be one being drawn anew.
        if (m.toldWaiting && m.selectorClosedAt === undefined) {
          m.selectorClosedAt = now
          return
        }
      }
      // Answered: it goes only once the agent waits at its prompt, and only if no one has typed
      // there since (then the person is using the session, and the message is dropped, said so).
      if (m.selectorClosedAt !== undefined && (lastInputAt.get(sessionId) ?? 0) > m.selectorClosedAt) {
        d.term.write(`\r\n\x1b[33m[${t('Oyakata did not send the first message: the session was typed in after the question was answered')}]\x1b[0m\r\n`)
        finish(false)
        return
      }
      if (now - lastOutputAt < quiet) return why('screen not still, quiet=' + quiet + ' status=' + e.status)
      if (m.toldWaiting && (!['waiting', 'running', 'quiet'].includes(e.status) || inputWithin(sessionId, READY_AFTER_QUIET_MS))) return
      // A go-on never goes in over words in the box (another message being typed, or someone's own):
      // it waits, the clock stopped, until the box is empty.
      if (turnCome && (mailHolds.has(sessionId) || (e.vendor === 'claude' && claudeInputEmpty(screenLines(sessionId, 40, { withoutDim: true })) === false))) {
        m.since = now
        return why('words in the box, mailHolds=' + mailHolds.has(sessionId) + ' screen=' + JSON.stringify(screenLines(sessionId, 8, { withoutDim: true })))
      }
      // Ready, but its turn has not come (see goOnNow): the clock stops meanwhile.
      const turn = turnCome ? turnCome() : true
      if (turn === 'never') return finish(false)
      if (!turn) {
        m.since = now
        return why('not its turn')
      }
      why('sends')
      finish(() => sendMessage(sessionId, m.text, m.vendor, m.attachments, files.source))
    }, 300),
  }
  firstMessages.set(sessionId, m)
  // Shown in the chat at once, waiting for the agent.
  firstMessageWaiting(sessionId, { text, files: files.attachments.length })
}
