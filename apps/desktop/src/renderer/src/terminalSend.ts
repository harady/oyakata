import { isHere, parsePlace, placePlatform, chatInput, chatPastes, terminalDropPastes, pathForTerminal, isCodexCompactCommand, selectorOpen, inputBoxOpen, claudeInputTyped, claudeInputHolds, type ChatAttachment, type TurnSource, type Session } from '@oyakata/core'
import { streamingReplyOf } from './streamingReplies'
import { t } from './i18n'
import { firstMessageDone } from './firstMessages'
import type { WhileOpening } from '../../shared/api'
import { sendToCodex } from './codexStartAgain'
import { forgetRefused, refusedFiles, sendThere } from './filesThere'
import { inputFreeAt, entered, lastInputAt, composing, typedAfterMail, mailHolds, mailNotTyped, firstMessages, startedShellOf, entries, sessionsSource } from './terminalState'
import type { Drawing, MailHold } from './terminalTypes'
import { replaying, screenLines } from './terminalScreen'
import { isGoOnWords } from './goOnWords'

export { goOnWords, isGoOnWords } from './goOnWords'

export const BACKSPACE_KEY = String.fromCharCode(127)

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

/**
 * Puts text the app made (lines of a file, notes on changes, failing checks) in a session's
 * terminal, as one paste and never with Enter, with control characters removed. Only where the
 * program takes a paste as one, it is asking nothing, and Claude Code and Codex show their input
 * box. 'held' when not now, 'gone' when its terminal is not running here.
 */
export function pasteDraft(sessionId: string, text: string): 'pasted' | 'held' | 'gone' {
  const e = entries.get(sessionId)
  const d = e?.drawing
  if (!e || !d?.opened || replaying(d) || e.stream || e.status === 'not-started' || e.status === 'exited') return 'gone'
  const clean = chatInput(text)
  if (!clean || !d.term.modes.bracketedPasteMode || e.status === 'needs-approval' ||
    !inputBoxOpen(e.vendor, screenLines(sessionId, 40, { currentScreen: true, withoutDim: true }), screenLines(sessionId, 40, { currentScreen: true }))) return 'held'
  d.term.paste(clean)
  d.term.focus()
  return 'pasted'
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
    const compact = e.vendor === 'codex' && isCodexCompactCommand(text, attachments.length)
    if (e.vendor === 'codex' && streamingReplyOf(sessionId).compactingSince !== undefined) return compact
    const send = (opening?: WhileOpening) => window.oyakata.streamSend(sessionId, text, attachments, source, undefined, opening).catch(() => false)
    return e.vendor === 'codex' && !compact ? sendToCodex(sessionId, whileOpening, send) : send(whileOpening)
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
  // With images, whether it went is known only once Claude Code shows them: the answer waits for that.
  let settle: (went: boolean) => void = () => {}
  const answer = images ? new Promise<boolean>((resolve) => { settle = resolve }) : true
  const put = (async () => {
    if (before) {
      await before.catch(() => {})
      await pause(SUBMIT_AFTER_MS)
    } else await pause(startAt - now)
    // An image given up on that only showed after it was stopped being looked for.
    const late = lateImages.get(sessionId)
    if (late && lateImages.delete(sessionId) && e.drawing === d && !typedSince(sessionId, late.since)) {
      clearImages(sessionId, d, late.paths)
      pastedAt = Date.now()
    }
    const boxImages = images ? imagesInBox(sessionId) : null
    for (const [i, paste] of pastes.entries()) {
      if (i > 0 && typedSince(sessionId, pastedAt)) typedBetween = true
      if (hold?.cancelled) continue
      const marks = i < images ? imagesInBox(sessionId) : null
      if (isGoOnWords(text)) console.log('GOON paste same=' + (e.drawing === d) + ' before=' + !!before + ' bracketed=' + d.term.modes.bracketedPasteMode + '')
      if (e.drawing === d) d.term.paste(paste)
      if (hold) {
        hold.pasted = true
        hold.pastedAt = Date.now()
      }
      pastedAt = Date.now()
      typedAfterMail.set(sessionId, '')
      // Words or Enter that go in before Claude Code has taken an image in go without it, and
      // the image with the next message. When it does not show the image, the words are not given:
      // they go back to who sent them, and the image is taken out of the box if it shows after all.
      if (i < images && !(await imageTaken(sessionId, paste, marks, () => e.drawing !== d))) {
        if (inputFreeAt.get(sessionId) === freeAt) inputFreeAt.set(sessionId, Date.now())
        settle(false)
        after?.('held')
        // Only from a box that held no image before: one there already may be the person's own.
        if (boxImages === 0) await takeOut(sessionId, d, () => e.drawing !== d, pastes.slice(0, i + 1), pastedAt)
        return
      }
    }
    if (images || before) {
      const pastedFreeAt = Date.now() + enterAfter + SUBMIT_AFTER_MS
      if (inputFreeAt.get(sessionId) === freeAt) inputFreeAt.set(sessionId, pastedFreeAt)
      freeAt = pastedFreeAt
    }
    await pause(enterAfter)
    if (isGoOnWords(text)) console.log('GOON after pause same=' + (e.drawing === d) + ' typedBetween=' + typedBetween + ' typedSince=' + typedSince(sessionId, pastedAt) + '')
    if (e.drawing !== d) {
      settle(false)
      return after?.('gone')
    }
    // Someone has typed there since the first paste, or is putting words together with an IME:
    // Enter would send their words with it. The message is left in the box, where they see it.
    if (hold?.cancelled || unsent || typedBetween || typedSince(sessionId, pastedAt)) {
      // It is in the box, not to be given back as well.
      settle(true)
      return after?.('held')
    }
    if (hold) hold.entered = true
    window.oyakata.notePrompt(sessionId, source)
    if (isGoOnWords(text)) console.log('GOON enter')
    d.term.input('\r', true)
    settle(true)
    after?.('sent')
    entered.set(sessionId, { text: last, since: Date.now(), at: Date.now(), own: isGoOnWords(text) })
    // A command is never entered again: it may start no turn, and Enter would then answer the
    // screen it opened (as the choice of how to sign in).
    if (!COMMAND.test(text.trimStart())) confirmSubmitted(sessionId, 2, freeAt)
    if (isGoOnWords(text)) watchOwnWords(sessionId, entered.get(sessionId))
  })()
  going.set(sessionId, put)
  void put.catch(() => {}).then(() => {
    settle(false)
    if (going.get(sessionId) === put) going.delete(sessionId)
  })
  return answer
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
/** An image in a box, as Claude Code shows it: "[Image #2]", which a narrow box may break over two lines. */
const IMAGE_MARK = /\[Image\s*#\s*\d+\]/g
/** How many images a box holds. */
const imageMarks = (box: string) => (box.match(IMAGE_MARK) ?? []).length
/** A path or a box's words, as compared: however they are quoted, wrapped or slashed. */
const plain = (s: string) => s.replace(/["'\s]/g, '').replace(/\\/g, '/')

/** How many images Claude Code's input box shows, or null when no box can be read. */
function imagesInBox(sessionId: string): number | null {
  const box = claudeBox(sessionId)
  return box === null ? null : imageMarks(box)
}

/**
 * Waits for Claude Code to take in an image whose path was just pasted alone. It reads the file, and
 * shrinks a large one, before it shows "[Image #N]" in its box: 1.5 to 3.5 seconds for a 6 MB PNG
 * (Claude Code 2.1.346). A busy one can be long in coming to the paste at all, and shows nothing until
 * then, so only what the box shows counts: true once it shows one more image, or the path as words (a
 * file it could not read as an image, kept as text), or when `gone`. False when it shows neither
 * after IMAGE_TAKE_MAX_MS.
 */
async function imageTaken(sessionId: string, path: string, marks: number | null, gone: () => boolean): Promise<boolean> {
  const since = Date.now()
  for (;;) {
    await pause(IMAGE_LOOK_MS)
    if (gone()) return true
    const box = claudeBox(sessionId)
    if (box !== null && (imageMarks(box) > (marks ?? 0) || plain(box).includes(plain(path)))) return true
    if (Date.now() - since >= IMAGE_TAKE_MAX_MS) return false
  }
}

/** Images given up on that had not shown yet, and since when no one may have typed for them to be taken out. */
const lateImages = new Map<string, { paths: readonly string[]; since: number }>()

/**
 * Takes what of a message given up on is in Claude Code's box out of it, when the box holds nothing
 * else: its images, and paths kept as words. How many of them were there.
 */
function clearImages(sessionId: string, d: Drawing, paths: readonly string[]): number {
  const box = claudeBox(sessionId)
  if (!box) return 0
  let rest = plain(box.replace(IMAGE_MARK, ''))
  let found = imageMarks(box)
  for (const path of paths) {
    if (!rest.includes(plain(path))) continue
    rest = rest.replace(plain(path), '')
    found++
  }
  if (rest || !found) return 0
  d.term.input(BACKSPACE_KEY.repeat([...box].length), true)
  return found
}

/**
 * Watches for the images of a message given up on to show after all, and takes them out, so the next
 * message does not take them along. Left alone once someone has typed there.
 */
async function takeOut(sessionId: string, d: Drawing, gone: () => boolean, paths: readonly string[], pastedAt: number): Promise<void> {
  const until = Date.now() + IMAGE_TAKE_MAX_MS
  let since = pastedAt
  let out = 0
  while (out < paths.length) {
    await pause(IMAGE_LOOK_MS)
    if (gone() || typedSince(sessionId, since)) return
    const found = clearImages(sessionId, d, paths)
    if (found) {
      out += found
      since = Date.now()
    } else if (Date.now() >= until) {
      lateImages.set(sessionId, { paths, since })
      return
    }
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

/** Time for the agent to read an image pasted as its path before the next paste (see pasteFiles). */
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
