import { isHere, parsePlace, placePlatform, chatPastes, terminalDropPastes, pathForTerminal, isCodexCompactCommand, selectorOpen, claudeInputTyped, claudeInputHolds, claudePasting, type ChatAttachment, type TurnSource, type Session } from '@oyakata/core'
import { streamingReplyOf } from './streamingReplies'
import { t } from './i18n'
import { firstMessageDone } from './firstMessages'
import type { WhileOpening } from '../../shared/api'
import { forgetRefused, refusedFiles, sendThere } from './filesThere'
import { inputFreeAt, entered, lastInputAt, composing, typedAfterMail, mailHolds, mailNotTyped, firstMessages, startedShellOf, entries, sessionsSource } from './terminalState'
import type { Drawing, GoOnCause, MailHold } from './terminalTypes'
import { replaying, screenLines } from './terminalScreen'

export const BACKSPACE_KEY = String.fromCharCode(127)

/**
 * What a session cut off mid-turn is asked as it resumes, or told when only the work it had left in
 * the background was cut off. It says what was restarted, so an agent
 * whose session host alone was restarted does not take it for the app gone down.
 */
export const goOnWords = (cause: GoOnCause = 'app') => {
  switch (cause) {
    case 'app': return t('Oyakata restarted while you were working, so your work stopped partway. Please continue from where you left off.')
    case 'host': return t("Oyakata's session host was restarted while you were working, so your work stopped partway. Please continue from where you left off.")
    case 'app-background': return t('Oyakata restarted, so the work you had left running in the background stopped, and will not report back. Check how far it got, then start again what you still need.')
    case 'host-background': return t("Oyakata's session host was restarted, so the work you had left running in the background stopped, and will not report back. Check how far it got, then start again what you still need.")
  }
}
const GO_ON_CAUSES: readonly GoOnCause[] = ['app', 'host', 'app-background', 'host-background']
/**
 * The Japanese requests as they were worded before the app was called by its name in them. A
 * conversation written then still holds them, and a box can still hold one a run of the app typed
 * before it was updated, so they are known as the request to go on too.
 */
const FORMER_GO_ON_WORDS = [
  '親方が再起動したため、作業が途中で止まりました。止まったところから続けてください。',
  '親方のセッションホストを再起動したため、作業が途中で止まりました。止まったところから続けてください。',
]
/** Whether words are one of the requests to go on, whatever cut the session off. */
export const isGoOnWords = (text: string, same: (a: string, b: string) => boolean = (a, b) => a === b) =>
  GO_ON_CAUSES.some((cause) => same(text, goOnWords(cause))) || FORMER_GO_ON_WORDS.some((former) => same(text, former))
/** Delay between the pasted message and Enter, so the agent has taken in the paste first. */
export const SUBMIT_AFTER_MS = 120
/** More time before Enter after a paste of several lines. */
export const MULTILINE_EXTRA_MS = 800

/** A message that is one of the agent's commands (`/login`, `/code-review high`), not a path. */
const COMMAND = /^\/[\w:-]+(\s|$)/

/**
 * Puts text in a session's terminal as a paste, without pressing Enter: a person reads it over and
 * sends it. False when its terminal is not running here.
 */
/** A file's path as it is typed into this session's terminal (quoted for the shell a Shell session runs), or null if it cannot be written safely. */
export function typedPath(session: Session, path: string): string | null {
  return pathForTerminal(path, placePlatform(session.cwd, window.oyakata.platform), session.vendor !== 'shell' || !isHere(session.cwd) ? undefined : startedShellOf(session.id))
}

export function pasteWithoutSending(sessionId: string, text: string): boolean {
  const e = entries.get(sessionId)
  const d = e?.drawing
  if (!e || !d?.opened || replaying(d) || e.stream || e.status === 'not-started' || e.status === 'exited') return false
  d.term.paste(text)
  d.term.focus()
  return true
}

/** The name of the other machine a session runs on, which cannot read this computer's files; null on this computer. */
export function machineOf(sessionId: string): string | null {
  const cwd = sessionsSource().find((s) => s.id === sessionId)?.cwd
  return (cwd && parsePlace(cwd)?.machine?.name) || null
}

/**
 * Sends a message from the chat view's message box to the agent, exactly as
 * if it were pasted into the terminal and Enter pressed. Returns false when
 * the session's terminal is not running. For an agent on another machine, the
 * files attached are sent there first; when one cannot be, nothing goes.
 * `unsent`: only put in the box, for the person to read over and send.
 */
export function sendMessage(sessionId: string, text: string, vendor = '', attachments: readonly ChatAttachment[] = [], source: TurnSource = 'background', after?: (outcome: 'sent' | 'held' | 'gone') => void, hold?: MailHold, unsent = false, whileOpening?: WhileOpening): boolean | Promise<boolean> {
  if (!attachments.length) forgetRefused(sessionId)
  const machine = attachments.length ? machineOf(sessionId) : null
  if (!machine) return sendHere(sessionId, text, vendor, attachments, source, after, hold, unsent, whileOpening)
  const e = entries.get(sessionId)
  if (!e || e.status === 'not-started' || e.status === 'exited') return false
  return sendThere(sessionId, machine, attachments, !!e.stream).then((there) => there !== null && sendHere(sessionId, text, vendor, there, source, after, hold, unsent, whileOpening))
}

function sendHere(sessionId: string, text: string, vendor: string, attachments: readonly ChatAttachment[], source: TurnSource, after?: (outcome: 'sent' | 'held' | 'gone') => void, hold?: MailHold, unsent = false, whileOpening?: WhileOpening): boolean | Promise<boolean> {
  const e = entries.get(sessionId)
  if (e?.stream) {
    if (e.status === 'not-started' || e.status === 'exited' || (!text.trim() && !attachments.length)) return false
    if (e.vendor === 'codex' && streamingReplyOf(sessionId).compactingSince !== undefined) {
      return isCodexCompactCommand(text, attachments.length)
    }
    return window.oyakata.streamSend(sessionId, text, attachments, source, undefined, whileOpening).catch(() => false)
  }
  const pastes = chatPastes(vendor, text, attachments)
  const d = e?.drawing
  if (!e || !d?.opened || replaying(d) || !pastes.length || e.status === 'not-started' || e.status === 'exited') return false
  // Each paste is its own bracketed paste, so an image path pasted alone is taken in as an image
  // before the next paste begins (Claude Code shows it in its box). A message sent while the one before
  // still waits for its Enter starts after it, so the two do not run into one.
  // A message from another session still waiting for its Enter in this box would be sent with this
  // one as a single message: it is taken out again, and given after this one.
  if (!hold) pullMailBack(sessionId, d)
  // The app's own words (asking it to go on) left in the box, unsent, would go with this message as one.
  if (!hold) {
    takeOwnWordsBack(sessionId, d)
    dropGoOnWaiting(sessionId)
  }
  // Claude Code's images go first, each pasted alone; Enter follows the last paste.
  const images = vendor === 'claude' ? attachments.filter((a) => a.image).length : 0
  const last = pastes[pastes.length - 1] ?? ''
  // A long paste takes the agent longer to take in before Enter counts as sending it. Codex
  // treats an Enter that comes right after many lines as one more line of the paste.
  const enterAfter = SUBMIT_AFTER_MS + (last.includes('\n') ? MULTILINE_EXTRA_MS : 0) + Math.min(2000, Math.round(last.length / 40))
  const now = Date.now()
  // A message still going into the box before this one: this one follows it, a moment after its
  // Enter, so the two do not run into one.
  const before = going.get(sessionId)
  const startAt = Math.max(now, inputFreeAt.get(sessionId) ?? 0)
  // The box is this message's until its Enter, for as long as its images could take to go in.
  let freeAt = startAt + images * IMAGE_TAKE_MAX_MS + enterAfter + SUBMIT_AFTER_MS
  inputFreeAt.set(sessionId, freeAt)
  // When the app's own last paste went in: keys pressed after it are someone's. A paste is input in
  // the terminal too, so keys pressed between two of its pastes (an image's and the words') are
  // noted as the next goes in.
  let pastedAt = now
  let typedBetween = false
  const put = (async () => {
    if (before) {
      await before.catch(() => {})
      await pause(SUBMIT_AFTER_MS)
    } else await pause(startAt - now)
    for (const [i, paste] of pastes.entries()) {
      if (i > 0 && typedSince(sessionId, pastedAt)) typedBetween = true
      if (hold?.cancelled) continue
      const marks = i < images ? imagesInBox(sessionId) : null
      if (e.drawing === d) d.term.paste(paste)
      if (hold) {
        hold.pasted = true
        hold.pastedAt = Date.now()
      }
      pastedAt = Date.now()
      typedAfterMail.set(sessionId, '')
      // Words or Enter that went in while Claude Code still reads an image would go without it, and
      // the image with the next message. When it is still reading it after a long while, the words
      // are not given: the message shows as not delivered.
      if (i < images && !(await imageTaken(sessionId, paste, marks, () => e.drawing !== d))) {
        if (inputFreeAt.get(sessionId) === freeAt) inputFreeAt.set(sessionId, Date.now())
        return after?.('held')
      }
    }
    if (images || before) {
      const pastedFreeAt = Date.now() + enterAfter + SUBMIT_AFTER_MS
      if (inputFreeAt.get(sessionId) === freeAt) inputFreeAt.set(sessionId, pastedFreeAt)
      freeAt = pastedFreeAt
    }
    await pause(enterAfter)
    if (e.drawing !== d) return after?.('gone')
    // Someone has typed there since the first paste, or is putting words together with an IME:
    // Enter would send their words with it. The message is left in the box, where they see it.
    if (hold?.cancelled || unsent) return after?.('held')
    if (typedBetween || typedSince(sessionId, pastedAt)) return after?.('held')
    if (hold) hold.entered = true
    window.oyakata.notePrompt(sessionId, source)
    d.term.input('\r', true)
    after?.('sent')
    entered.set(sessionId, { text: last, since: Date.now(), at: Date.now(), own: isGoOnWords(text) })
    // A command is never entered again: it may start no turn, and Enter would then answer the
    // screen it opened (as the choice of how to sign in).
    if (!COMMAND.test(text.trimStart())) confirmSubmitted(sessionId, 2, freeAt)
    if (isGoOnWords(text)) watchOwnWords(sessionId, entered.get(sessionId))
  })()
  going.set(sessionId, put)
  void put.finally(() => {
    if (going.get(sessionId) === put) going.delete(sessionId)
  })
  return true
}

/** The message each session's box is taking in now, if any: the next one waits for it (see sendMessage). */
const going = new Map<string, Promise<void>>()

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, Math.max(0, ms)))

/** How often Claude Code's box is looked at while it takes in a pasted image. */
const IMAGE_LOOK_MS = 50
/** How long Claude Code is given to take in a pasted image before the message is given up. */
const IMAGE_TAKE_MAX_MS = 30_000

/** What Claude Code's input box holds, or null when no box can be read on its screen. */
const claudeBox = (sessionId: string) => claudeInputTyped(screenLines(sessionId, 40, { currentScreen: true, withoutDim: true }))
/** How many images a box holds: Claude Code shows each as "[Image #2]". */
const imageMarks = (box: string) => (box.match(/\[Image #\d+\]/g) ?? []).length

/** How many images Claude Code's input box shows, or null when no box can be read. */
function imagesInBox(sessionId: string): number | null {
  const box = claudeBox(sessionId)
  return box === null ? null : imageMarks(box)
}

/**
 * Waits for Claude Code to take in an image whose path was just pasted alone. It reads the file, and
 * shrinks a large one, before it shows "[Image #N]" in its box: 1.5 to 3.5 seconds for a 6 MB PNG
 * (Claude Code 2.1.346), while "Pasting…" shows under the box. True once the box shows one more
 * image, or the path as words (a file it could not read as an image, kept as text, at once), or when
 * `gone`. After a moment, it is waited for only while Claude Code still says "Pasting…": with
 * nothing on the screen to tell (a box that cannot be read, a version that draws it otherwise), it
 * goes on then, as it always did. False when Claude Code still says so after IMAGE_TAKE_MAX_MS.
 */
async function imageTaken(sessionId: string, path: string, marks: number | null, gone: () => boolean): Promise<boolean> {
  const plain = (s: string) => s.replace(/["'\s]/g, '').replace(/\\/g, '/')
  const since = Date.now()
  for (;;) {
    await pause(IMAGE_LOOK_MS)
    if (gone()) return true
    const box = marks === null ? null : claudeBox(sessionId)
    if (marks !== null && box !== null && (imageMarks(box) > marks || plain(box).includes(plain(path)))) return true
    const waited = Date.now() - since
    if (waited >= IMAGE_PASTE_MS && !claudePasting(screenLines(sessionId, 40, { currentScreen: true }))) return true
    if (waited >= IMAGE_TAKE_MAX_MS) return false
  }
}

/**
 * Takes a message from another session out of Claude Code's box again when a message from the chat
 * is about to go in before its Enter: the box holds only that message (it was typed into an empty
 * box, and nobody has typed since), so Backspace takes it out (more of them than it has characters
 * is harmless, and a long one shown as a label goes with the first). Its Enter is cancelled, and it
 * counts as not typed (why 'typing'): the app gives it again once this message has gone in.
 */
export function pullMailBack(sessionId: string, d: Drawing): void {
  const hold = mailHolds.get(sessionId)
  if (!hold || hold.entered || hold.cancelled) return
  // Someone typing in the terminal too is left to takeMailBack: their words are in the box with it.
  if (hold.pasted && typedSince(sessionId, hold.pastedAt)) return
  hold.cancelled = true
  if (hold.pasted) d.term.input(BACKSPACE_KEY.repeat([...hold.paste].length), true)
  inputFreeAt.set(sessionId, Date.now())
  mailNotTyped.set(sessionId, { why: 'typing', at: Date.now() })
}

/** How often, and for how long, the app's own words left in the box are looked at (see watchOwnWords). */
const OWN_WORDS_LOOK_MS = 20_000
const OWN_WORDS_WATCH_MS = 60 * 60_000

/**
 * The request to go on is the app's, and nobody is watching for it: while Claude Code's box still
 * holds it, unsent (its Enter was dropped, and the five minutes of confirmSubmitted are over),
 * Enter is pressed again, until it goes or someone types there or sends a message of their own
 * (which takes it out: see takeOwnWordsBack).
 */
export function watchOwnWords(sessionId: string, sent: { since: number; at: number } | undefined): void {
  if (!sent) return
  const timer = setInterval(() => {
    const e = entries.get(sessionId)
    const last = entered.get(sessionId)
    if (last !== sent || !e?.drawing || e.status === 'exited' || Date.now() - sent.since > OWN_WORDS_WATCH_MS) return clearInterval(timer)
    // Someone has typed there since, or is putting words together: Enter would send theirs with it.
    if (typedSince(sessionId, last.at) || selectorOpen(screenLines(sessionId)) || e.status === 'needs-approval') return clearInterval(timer)
    if (!unsentInBox(sessionId, true)) return
    e.drawing.term.input('\r', true)
    last.at = Date.now()
  }, OWN_WORDS_LOOK_MS)
}

/**
 * A request to go on still waiting for its turn is dropped when a person sends the session a message
 * of their own: they have spoken, and the request would come after it, or be held in front of what
 * others send meanwhile.
 */
export function dropGoOnWaiting(sessionId: string): void {
  const m = firstMessages.get(sessionId)
  if (!m || !isGoOnWords(m.text)) return
  clearInterval(m.timer)
  firstMessages.delete(sessionId)
  firstMessageDone(sessionId)
}

/**
 * Takes the app's own words (asking a session to go on) out of Claude Code's box when its Enter was
 * dropped and a message of someone's is about to be pasted: the box holds just those words, and
 * nothing has been typed there since. Left in, the two would be sent as one message. The words are
 * not given again: what the person says now goes in their place.
 */
export function takeOwnWordsBack(sessionId: string, d: Drawing): void {
  const last = entered.get(sessionId)
  if (!last?.own || !unsentInBox(sessionId, true)) return
  entered.delete(sessionId)
  d.term.input(BACKSPACE_KEY.repeat([...last.text].length), true)
  inputFreeAt.set(sessionId, Date.now())
}

/** How long Enter is pressed again while Claude Code's box still holds the message sent (see confirmSubmitted). */
const UNSENT_ENTER_MS = 5 * 60_000

/**
 * Whether Claude Code's input box holds, unsent, the message last sent to it here: the box holds
 * just that paste, and nothing has been typed in the terminal since its Enter. Claude Code takes a
 * paste while it is still getting ready (resuming a long conversation, say), but drops an Enter
 * then: the message is left in its box, as if someone had written it there. Only for a while after
 * it was sent: Enter is pressed again meanwhile, and the terminal's view kept for it.
 */
export function unsentInBox(sessionId: string, anyAge = false): boolean {
  const last = entered.get(sessionId)
  if (!last || (!anyAge && Date.now() - last.since > UNSENT_ENTER_MS) || (lastInputAt.get(sessionId) ?? 0) > last.at) return false
  const typed = claudeInputTyped(screenLines(sessionId, 40, { currentScreen: true, withoutDim: true }))
  return typed !== null && claudeInputHolds(typed, last.text)
}

/**
 * Whether someone has typed in a session's terminal after `at`, or is putting words together with
 * an IME there (not in the terminal yet, so no key has been seen).
 */
export function typedSince(sessionId: string, at: number): boolean {
  return (lastInputAt.get(sessionId) ?? 0) > at || composing.has(sessionId)
}

/** Time for the agent to read an image pasted as its path before the next paste, where its box cannot be read. */
export const IMAGE_PASTE_MS = 500

/** Types files' paths into a terminal: on another machine, those they have there once sent. */
export function pasteFiles(sessionId: string, vendor: string, files: readonly ChatAttachment[]): void {
  const machine = files.length ? machineOf(sessionId) : null
  if (!machine) return pasteFilesHere(sessionId, vendor, files)
  void sendThere(sessionId, machine, files, false).then((there) => {
    if (there) return pasteFilesHere(sessionId, vendor, there)
    entries.get(sessionId)?.drawing?.term.write(`\r\n\x1b[33m[${refusedFiles(sessionId)}]\x1b[0m\r\n`)
  })
}

/** A moment apart, so each image path is taken in on its own. */
function pasteFilesHere(sessionId: string, vendor: string, files: readonly ChatAttachment[]): void {
  const e = entries.get(sessionId)
  const d = e?.drawing
  if (!e || !d?.opened || replaying(d) || e.status === 'not-started' || e.status === 'exited') return
  const pastes = terminalDropPastes(vendor, files)
  inputFreeAt.set(sessionId, Math.max(inputFreeAt.get(sessionId) ?? 0, Date.now() + pastes.length * IMAGE_PASTE_MS))
  pastes.forEach((paste, i) => setTimeout(() => {
    if (e.drawing === d) d.term.paste(paste)
  }, i * IMAGE_PASTE_MS))
  d.term.focus()
}

/** How long after sending a first message the agent should have started on it. */
export const SUBMIT_CHECK_MS = 3000

/**
 * A freshly started agent can take the paste but miss the Enter after it
 * (Codex does, while it is still starting up), leaving the message in its
 * input box. With hooks, the prompt being taken changes the status; when
 * nothing at all has changed by then, Enter is pressed again, unless something else has been
 * sent since (`freeAt` marks this message): that Enter would then go to what the later one opened.
 * Claude Code shows it: while its box still holds the message, Enter is pressed again whatever has
 * changed (a resumed session reports its start meanwhile), for a while. Never once someone has
 * typed in the terminal since the paste, nor while they put words together with an IME.
 */
export function confirmSubmitted(sessionId: string, tries: number, freeAt: number): void {
  const e = entries.get(sessionId)
  // Only where hooks report the prompt: a missed Enter is then the one case where nothing
  // changes at all. Anything else (working, an approval prompt, a quick answer) ends the check,
  // so Enter never lands on a question the agent is asking.
  if (!e || e.statusSource !== 'hooks') return
  const before = e.changes
  setTimeout(() => {
    const now = entries.get(sessionId)
    if (now !== e || !now.drawing || now.status === 'exited' || now.status === 'needs-approval') return
    if (inputFreeAt.get(sessionId) !== freeAt) return
    // A screen of the agent's own has opened since: Enter would answer it.
    if (selectorOpen(screenLines(sessionId))) return
    // Someone has typed there since, or is putting words together with an IME: Enter would send
    // their words with it.
    const last = entered.get(sessionId)
    if (typedSince(sessionId, last?.at ?? Date.now())) return
    if (!(now.vendor === 'claude' && unsentInBox(sessionId)) && (tries <= 0 || now.changes !== before)) return
    now.drawing.term.input('\r', true)
    if (last) last.at = Date.now()
    confirmSubmitted(sessionId, tries - 1, freeAt)
  }, SUBMIT_CHECK_MS)
}
