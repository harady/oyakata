import { chatPastes, claudeAsksAfterBox, claudeInputEmpty, claudeInputTyped, codexInputEmpty, draftShown, screenShape, selectorOpen, type MailNotNow } from '@oyakata/core'
import { t } from './i18n'
import { FOR_THE_LOG } from '../../shared/pageLog'
import { entries, currentPool, composing, typedAfterMail, mailHolds, mailNotTyped, firstMessages, inputFreeAt, lastInputAt, outputAt, looksAfter, inputWithin } from './terminalState'
import type { MailHold } from './terminalTypes'
import { replaying, screenLines, claudeCursorAtPromptStart } from './terminalScreen'
import { codexStartedAgain } from './codexStartAgain'
import { sendMessage, SUBMIT_AFTER_MS, MULTILINE_EXTRA_MS, SUBMIT_CHECK_MS, BACKSPACE_KEY, isGoOnWords } from './terminalSend'
import { READY_AFTER_QUIET_MS, PROMPT_SETTLE_MS } from './terminalFirstMessage'

/** A message from another session waits this long after anything typed in the terminal. */
const MAIL_AFTER_INPUT_MS = 5000

/**
 * Types a message from another session (`oyakata session send`) and sends it, if the agent is at
 * rest at its prompt now: its turn over, its screen drawn and still, no selector of its own open,
 * nothing typed there lately or being put together, and (Claude Code and Codex) its input box empty, so the
 * message never takes in someone's half-written words. False when not now: the app tries again,
 * and why is kept for it (see mailNotTypedWhy). `midTurn`: into the turn under way instead, while
 * Claude Code in a terminal works (see typeIntoTurn). `scheduled`: a scheduled task's prompt.
 */
export function typeMail(sessionId: string, text: string, vendor: string, midTurn = false, checkOnly = false, scheduled = false): boolean | Promise<boolean | 'unsure'> {
  const why = mailNotNow(sessionId, vendor, midTurn) ?? (scheduled && typedUnseen(sessionId, vendor) ? 'draft' : null)
  if (why) {
    mailNotTyped.set(sessionId, { why, at: Date.now() })
    return false
  }
  mailNotTyped.delete(sessionId)
  const e = entries.get(sessionId)
  if (e) e.noInputBoxSince = e.noInputBoxTold = e.draftSince = e.draftTold = undefined
  if (checkOnly) {
    if (!e?.stream || vendor !== 'codex') return true
    // Started again first, it takes the message a while later, once it has opened its conversation.
    return codexStartedAgain(sessionId).then((again) => {
      if (again) mailNotTyped.set(sessionId, { why: 'opening', at: Date.now() })
      return !again
    })
  }
  if (midTurn) return typeIntoTurn(sessionId, text, vendor)
  const source = scheduled ? 'schedule' : 'mail'
  if (entries.get(sessionId)?.stream) {
    // Kept by a chat still opening its conversation, it would be lost, told as sent, if that failed.
    return Promise.resolve(sendMessage(sessionId, text, vendor, [], source, undefined, undefined, false, 'refuse')).then((sent) => {
      if (!sent) mailNotTyped.set(sessionId, { why: 'opening', at: Date.now() })
      return sent
    })
  }
  if (vendor !== 'claude') return sendMessage(sessionId, text, vendor, [], source)
  return typeMailAtRest(sessionId, text, vendor, source)
}

/** Whether words may be typed and not sent in an agent whose input box cannot be read on its screen: the keys pressed say so. */
function typedUnseen(sessionId: string, vendor: string): boolean {
  const e = entries.get(sessionId)
  if (!e || e.stream || vendor === 'claude' || vendor === 'codex') return false
  return e.typedLength !== undefined && e.typedLength !== 0
}

/** How long a terminal just taken up may take to draw its screen again (see nothingUnsent). */
const SCREEN_DRAWN_MS = 8000
/** More lines than a terminal has rows. */
const WHOLE_SCREEN = 1000

/**
 * Whether nothing typed waits unsent in a session's terminal, whose agent is at rest: looked at
 * before the agent of a finished run is stopped, as the words would go with it. 'unsure': its
 * screen did not come, or shows neither an input box nor a menu in its place.
 */
export async function nothingUnsent(sessionId: string, vendor: string): Promise<boolean | 'unsure'> {
  let seen: ReturnType<typeof unsentThere> = 'unseen'
  for (const until = Date.now() + SCREEN_DRAWN_MS; Date.now() < until; await new Promise((r) => setTimeout(r, 200))) {
    seen = unsentThere(sessionId, vendor)
    if (seen !== 'unseen') break
  }
  if (seen === 'words') mailNotTyped.set(sessionId, { why: 'draft', at: Date.now() })
  return seen === 'unseen' ? 'unsure' : seen !== 'words'
}

function unsentThere(sessionId: string, vendor: string): 'words' | 'none' | 'unseen' {
  const e = entries.get(sessionId)
  if (!e) return 'unseen'
  if (composing.has(sessionId) || blocksMail(sessionId) || typedUnseen(sessionId, vendor)) return 'words'
  // What is written in a chat's box is kept by the app.
  if (e.stream) return 'none'
  const d = e.drawing
  if (!d?.opened || replaying(d)) return 'unseen'
  // Its box is not read: the keys say it, as far as this page has seen them since its agent started.
  if (vendor !== 'claude' && vendor !== 'codex') return e.typedLength === undefined ? 'unseen' : 'none'
  const lines = screenLines(sessionId, WHOLE_SCREEN, { currentScreen: true })
  if (!lines.some((line) => line.trim()) || Date.now() - (outputAt.get(sessionId) ?? 0) < PROMPT_SETTLE_MS) return 'unseen'
  const text = screenLines(sessionId, WHOLE_SCREEN, { currentScreen: true, withoutDim: true })
  const draft = draftShown(vendor, text, lines, vendor === 'claude' && claudeCursorAtPromptStart(d))
  // Neither the box nor a menu is found: what was typed since the last Enter is taken to be there.
  if (draft === null) return e.typedLength === undefined || e.typedLength === 0 ? 'unseen' : 'words'
  return draft ? 'words' : 'none'
}

/** Keys that take a message out of Claude Code's input box again (see typeMailAtRest). */
const RIGHT_KEY = String.fromCharCode(27) + '[C'
const LEFT_KEY = String.fromCharCode(27) + '[D'

/**
 * Types a message from another session into Claude Code's box at rest, and sends it. Should
 * someone start typing in the box before Enter (a voice-input app pastes whole sentences), Enter is
 * held back as always; and the message is taken out of the box again, leaving just their words, so
 * that their own Enter sends only what they wrote. It then counts as not typed (why 'typing'):
 * the app gives it again once they have stopped. 'unsure' if it may be left in the box.
 */
export function typeMailAtRest(sessionId: string, text: string, vendor: string, source: 'mail' | 'schedule' = 'mail'): Promise<boolean | 'unsure'> | boolean {
  const paste = chatPastes(vendor, text, [])[0]
  return new Promise<boolean | 'unsure'>((resolve) => {
    const hold: MailHold = { paste: paste ?? text, pasted: false, pastedAt: 0, entered: false, cancelled: false }
    const started = sendMessage(sessionId, text, vendor, [], source, (outcome) => {
      if (mailHolds.get(sessionId) === hold) mailHolds.delete(sessionId)
      if (hold.cancelled) return resolve(false)
      if (outcome === 'sent') return resolve(true)
      if (outcome === 'gone') return resolve('unsure')
      resolve(takeMailBack(sessionId, paste ?? text))
    }, hold)
    if (started === false) return resolve(false)
    mailHolds.set(sessionId, hold)
  })
}

/**
 * Takes the message just pasted out of Claude Code's box, where someone has typed since: it is at
 * the start of the box (the box was empty), their words after it, all of them seen in the box (the
 * message as it was pasted, or what Claude Code shows in place of a long one). The cursor goes back
 * over their words, deletes the message (Backspace past the start of the box does nothing, so a long
 * message shown as one label goes as well), and goes forward again to the end. Anything else (keys
 * other than text typed, a screen of its own, words not all seen) is left in the box: 'unsure'.
 */
export function takeMailBack(sessionId: string, pasted: string): boolean | 'unsure' {
  const e = entries.get(sessionId)
  const d = e?.drawing
  if (!e || !d?.opened || replaying(d) || composing.has(sessionId)) return 'unsure'
  const theirs = (typedAfterMail.get(sessionId) ?? '').replace(/\x1b\[20[01]~/g, '').replace(/\r\n?/g, '\n')
  // eslint-disable-next-line no-control-regex
  if (!theirs || /[\x00-\x09\x0b-\x1f\x7f]/.test(theirs)) return 'unsure'
  const lines = screenLines(sessionId, 40, { currentScreen: true, withoutDim: true })
  if (selectorOpen(lines) || e.status === 'needs-approval') return 'unsure'
  const typed = claudeInputTyped(lines)
  if (typed === null) return 'unsure'
  const words = (text: string) => text.replace(/\s+/g, '')
  const box = words(typed)
  const label = /^\[Pastedtext#\d+(?:\+\d+lines?)?\]/.exec(box)?.[0]
  if (box !== words(pasted) + words(theirs) && !(label && box === label + words(theirs))) return 'unsure'
  // Claude Code may move and delete by a whole picture (a family, a skin tone) or by one code point.
  // That is not checked against the real one, so a message or words with such pictures stay in the box.
  const joined = (text: string) => [...new Intl.Segmenter().segment(text)].length !== [...text].length
  if (joined(theirs) || joined(pasted)) return 'unsure'
  const theirLength = [...theirs].length
  d.term.input(LEFT_KEY.repeat(theirLength) + BACKSPACE_KEY.repeat([...pasted].length) + RIGHT_KEY.repeat(theirLength), true)
  mailNotTyped.set(sessionId, { why: 'typing', at: Date.now() })
  return false
}

/** How long a message typed into a turn may wait in the box for Enter, a screen of Claude Code's own over it (see typeIntoTurn). */
const INTO_TURN_HOLD_MS = 10 * 60_000
/** How often the box is looked at meanwhile. */
const INTO_TURN_LOOK_MS = 250

/**
 * Types a message from another session into Claude Code's input box while it works, and sends it:
 * Claude Code takes it into the turn at its next step, as one a person sends meanwhile. Only into
 * its empty box (see mailNotNow). At work, Claude Code shows a paste in its box only a moment (a few
 * seconds) later: Enter waits till the box shows it, and while a screen of Claude Code's own covers
 * the box (a permission prompt or a question, opened since), as Enter would answer that. It goes
 * once the box is back with the message in it; never once someone types there meanwhile, into the
 * box (it would send their words with it) or over such a screen: keys pressed then may have answered
 * it, or gone into the box after it, and an agent at work may draw them there only later, so where
 * they went is never known for sure. The message is left in the box then, for them to send.
 *
 * Done once it is seen sent (the box empty after Enter); false if its agent ends before Enter (it
 * was never sent: why is kept, as typeMail keeps it); 'unsure' if it may be left in the box, never
 * seen sent (someone typed there, the box stayed covered too long, Enter did not send it, or its
 * terminal was drawn afresh), so that it is never given again.
 */
function typeIntoTurn(sessionId: string, text: string, vendor: string): false | Promise<boolean | 'unsure'> {
  const e = entries.get(sessionId)
  const d = e?.drawing
  const paste = chatPastes(vendor, text, [])[0]
  if (!e || !d?.opened || replaying(d) || !paste) return false
  d.term.paste(paste)
  const pastedAt = Date.now()
  intoTurnPending.add(sessionId)
  ownMailInputAt.set(sessionId, pastedAt)
  // What was last typed there by this: anything typed after it is someone else's.
  let ours = pastedAt
  const wait = SUBMIT_AFTER_MS + (paste.includes('\n') ? MULTILINE_EXTRA_MS : 0) + Math.min(2000, Math.round(paste.length / 40))
  inputFreeAt.set(sessionId, pastedAt + wait + SUBMIT_AFTER_MS)
  // Times Enter was pressed, and when last; times in a row the box was seen holding the message,
  // free for it, and seen empty after Enter.
  let entered = 0
  let enteredAt = 0
  let seen = 0
  let empty = 0
  // Whether the last Enter was pressed while a prompt waited for the message.
  let letThrough = false
  return new Promise((resolve) => {
    const end = (outcome: boolean | 'unsure') => {
      intoTurnPending.delete(sessionId)
      if (outcome === false) mailNotTyped.set(sessionId, { why: 'not-at-rest', at: Date.now() })
      resolve(outcome)
    }
    const look = () => {
      // Its agent gone: before Enter, the message went with it, never sent.
      if (e.status === 'exited') return end(entered ? 'unsure' : false)
      if (entries.get(sessionId) !== e || e.drawing !== d || composing.has(sessionId)) return end('unsure')
      // Keys pressed since, into the box or over a screen of Claude Code's own: never sent.
      if ((lastInputAt.get(sessionId) ?? 0) > ours) return end('unsure')
      const boxLines = screenLines(sessionId, 40, { currentScreen: true, withoutDim: true })
      // A prompt that waits for the words in the box is not over it: Enter sends them, answering nothing.
      const waits = claudeAsksAfterBox(boxLines)
      const open = !waits && (selectorOpen(screenLines(sessionId, 40, { currentScreen: true })) || e.status === 'needs-approval')
      const typed = claudeInputTyped(boxLines, !open && claudeCursorAtPromptStart(d))
      const box = typed === null ? null : typed === ''
      // Seen so twice in a row after Enter: taken in, the box empty (nobody's words left in it) or
      // gone under the prompt that waited for the message.
      const taken = box === true ? !open : box === null && letThrough && !waits
      empty = entered && taken ? empty + 1 : 0
      if (empty >= 2) return end(true)
      // Just pressed: given a moment to go before Enter is pressed again.
      const going = entered > 0 && Date.now() - enteredAt < SUBMIT_CHECK_MS
      // With a prompt waiting for the message, Enter is pressed once only: a screen drawn late still
      // shows it waiting after the words went, and another Enter would answer the prompt.
      const spent = entered > 0 && (waits || letThrough)
      seen = box === false && !open && !going && !spent ? seen + 1 : 0
      // Seen so twice in a row, so the paste has been taken in whole. Pressed again once, should
      // the first Enter have come too soon.
      if (seen >= 2) {
        if (entered === 2) return end('unsure')
        d.term.input('\r', true)
        ours = enteredAt = Date.now()
        ownMailInputAt.set(sessionId, ours)
        entered++
        letThrough = waits
        seen = 0
      }
      if (Date.now() - pastedAt < INTO_TURN_HOLD_MS) setTimeout(look, INTO_TURN_LOOK_MS)
      else end('unsure')
    }
    setTimeout(look, wait)
  })
}

/** Reports the failed attempt and, for a hidden Claude screen, prepares a fresh view for the retry. */
export function mailNotTypedWhy(sessionId: string, since: number): MailNotNow | undefined {
  const last = mailNotTyped.get(sessionId)
  if (!last || last.at < since) return undefined
  // A blank screen can still be waiting for its first output. Only retry if the replay finished.
  if (last.why === 'no-input-box' || (last.why === 'drawing' && entries.get(sessionId)?.drawing?.replayCompleted)) {
    replayHiddenMailScreen(sessionId)
  }
  if (last.why === 'no-input-box') tellNoInputBox(sessionId)
  return last.why
}

/** How long held mail may find no input box before the log is told what the screen shows instead. */
const NO_INPUT_BOX_TELL_MS = 60_000

/**
 * Held mail has found no input box on a session's screen for a while (its screen drawn anew too,
 * if it could be): the log is told, once in each idle period, what the screen shows instead (its
 * words hidden; see screenShape), its size, and where and how it is drawn, so that what keeps a
 * message out can be found.
 */
function tellNoInputBox(id: string): void {
  const e = entries.get(id)
  const d = e?.drawing
  if (!e || !d || e.noInputBoxTold) return
  e.noInputBoxSince ??= Date.now()
  if (Date.now() - e.noInputBoxSince < NO_INPUT_BOX_TELL_MS) return
  e.noInputBoxTold = true
  const b = d.term.buffer.active
  const output = outputAt.get(id)
  const facts = [
    `${e.vendor}, ${e.status}`,
    `${d.term.cols}x${d.term.rows}, ${b.type} screen, cursor at ${b.cursorX},${b.cursorY}`,
    !d.host.isConnected ? 'not in the page' : currentPool() && d.host.parentElement === currentPool() ? 'parked' : d.host.offsetParent === null ? 'not shown' : 'shown',
    looksAfter(id) ? 'looked after here' : 'looked after by another window',
    e.mailScreenReplayed ? 'drawn anew' : 'not drawn anew',
    replaying(d) ? 'still drawing' : 'drawn',
    output === undefined ? 'no output drawn' : `last output ${Math.round((Date.now() - output) / 1000)} s ago`,
  ]
  const shape = screenShape(screenLines(id, 40, { currentScreen: true, withoutDim: true }))
  console.warn(`${FOR_THE_LOG}Held mail found no input box on the screen of ${id} for ${Math.round((Date.now() - e.noInputBoxSince) / 1000)} s (${facts.join('; ')}). Its last lines, words hidden: ${JSON.stringify(shape)}`)
}

/**
 * A partial replay can leave an idle terminal's input box missing from its hidden view.
 * Ask for its output and a fresh draw once. The next delivery goes through the same checks.
 */
function replayHiddenMailScreen(id: string): void {
  const e = entries.get(id)
  const d = e?.drawing
  if (!e || (e.vendor !== 'claude' && e.vendor !== 'codex') || e.status === 'working' || !d?.opened || replaying(d) || !looksAfter(id) || e.mailScreenReplayed) return
  if (d.host.parentElement !== currentPool() && d.host.offsetParent !== null) return
  if (Date.now() - (outputAt.get(id) ?? 0) < READY_AFTER_QUIET_MS) return
  e.mailScreenReplayed = true
  const { baseY, viewportY } = d.term.buffer.active
  d.linesBack = baseY - viewportY
  d.awaitingReplay = true
  d.term.reset()
  window.oyakata.releaseTerminalView(id)
  window.oyakata.restoreTerminalView(id)
}

/**
 * Whether a first message not sent yet holds back messages from other sessions. A go-on waiting for
 * its turn does not: it may wait long (the computer is busy, its tab is not shown), and the mail
 * waits for nothing of its own (it goes at rest, into an empty box, as the go-on does).
 */
function blocksMail(sessionId: string): boolean {
  const m = firstMessages.get(sessionId)
  return !!m && !m.waitsForTurn
}

/** How often Enter is pressed again on a message of the app's own left in the box (see leftoverAppWords). */
const LEFTOVER_ENTER_MS = 20_000
const leftoverEnterAt = new Map<string, number>()
const leftoverTold = new Set<string>()
/**
 * A message of this run typed into a turn (see typeIntoTurn) sits in the box, and is itself
 * "[Oyakata: ..." words: it is not a leftover, and its keys are not someone's.
 */
const intoTurnPending = new Set<string>()
const ownMailInputAt = new Map<string, number>()
/** Words without their spaces and line breaks: the box wraps and indents what it holds. */
const squeezed = (text: string) => text.replace(/\s+/g, '')
/** Whether the box holds one of the requests to go on, as it wraps them. */
const goOnInBox = (typed: string) => isGoOnWords(typed, (a, b) => squeezed(a) === squeezed(b))

/**
 * Claude Code's box holds words that start as the app's own messages do ("[Oyakata: ...", or the request to go on): a message
 * from another session typed by an earlier run of the app, whose Enter was dropped, in an agent that
 * outlived the app (this run knows nothing of having typed it). Nobody has typed in the terminal
 * since this run began: the words are the app's, and Enter is pressed (again, every so often) once
 * the screen has settled. Should someone have typed there, the words may be theirs: they are left,
 * and said so once.
 */
function leftoverAppWords(sessionId: string, e: NonNullable<ReturnType<typeof entries.get>>, typed: string | null): void {
  const d = e.drawing
  if (!d || typed === null || !(typed.trimStart().startsWith('[Oyakata:') || goOnInBox(typed)) || mailHolds.has(sessionId) || intoTurnPending.has(sessionId)) return
  const now = Date.now()
  // Its own Enter, and a message it typed itself, are input in the terminal too: only keys after them are someone's.
  if ((lastInputAt.get(sessionId) ?? 0) > Math.max(leftoverEnterAt.get(sessionId) ?? 0, ownMailInputAt.get(sessionId) ?? 0)) {
    if (!leftoverTold.has(sessionId)) {
      leftoverTold.add(sessionId)
      d.term.write(`\r\n\x1b[33m[${t('Oyakata is holding a message from another session: words are left in the box')}]\x1b[0m\r\n`)
    }
    return
  }
  if (now - (outputAt.get(sessionId) ?? 0) < PROMPT_SETTLE_MS || now - (leftoverEnterAt.get(sessionId) ?? 0) < LEFTOVER_ENTER_MS) return
  console.warn(`${FOR_THE_LOG}Mail: ${sessionId}: pressing Enter on the app's own message left in the box`)
  d.term.input('\r', true)
  leftoverEnterAt.set(sessionId, Date.now())
}

/**
 * Someone is about to type into Claude Code's box, and it holds a message of the app's own that
 * never went (typed into a turn while its screen could not be read, as during a compaction, and
 * left there when the wait ran out): their words would go with it as one message. Enter is pressed
 * first, so the message goes on its own, and true is returned: the caller holds their keys back a
 * moment (LEFTOVER_KEY_DELAY_MS). Nothing is done when keys were pressed there since the app's own
 * last input (the words may be theirs), when a send of the app's is under way, or when the box
 * cannot be read now.
 */
export function sendLeftoverMailFirst(sessionId: string): boolean {
  const e = entries.get(sessionId)
  const d = e?.drawing
  if (!e || !d?.opened || e.vendor !== 'claude' || e.stream || replaying(d)) return false
  if (mailHolds.has(sessionId) || intoTurnPending.has(sessionId) || e.status === 'needs-approval' || e.status === 'exited') return false
  if ((lastInputAt.get(sessionId) ?? 0) > Math.max(leftoverEnterAt.get(sessionId) ?? 0, ownMailInputAt.get(sessionId) ?? 0)) return false
  const lines = screenLines(sessionId, 40, { currentScreen: true, withoutDim: true })
  if (selectorOpen(lines)) return false
  const typed = claudeInputTyped(lines)
  // A long message shows as a label: ours when this run typed a message there and no key came since.
  const ours = typed?.trimStart().startsWith('[Oyakata:') || (ownMailInputAt.has(sessionId) && /^\[Pasted text #\d+[^\]]*\]$/.test(typed?.trim() ?? ''))
  if (!ours) return false
  console.warn(`${FOR_THE_LOG}Mail: ${sessionId}: pressing Enter on the app's own message left in the box before someone types there`)
  // Not noted as an Enter of the app's own (leftoverEnterAt): someone is typing now, so from here the
  // box counts as holding their words. A screen not yet drawn again gets no second Enter.
  d.term.input('\r', true)
  return true
}

/** How long the first keys wait after Enter was pressed on a message left in the box (see sendLeftoverMailFirst). */
export const LEFTOVER_KEY_DELAY_MS = 600

/** How long held mail may find words in the input box before the log is told what shape they have. */
const DRAFT_TELL_MS = 60_000

/**
 * Held mail has found words in a Claude Code input box for a while: the log is told, once in each
 * idle period, what shape they have (words hidden; see screenShape), whether they start as the
 * app's own messages do, how long ago anyone typed in the terminal and how long ago this run did,
 * and whether the box was edited, so that whose words they are can be found.
 */
function tellDraft(id: string, e: NonNullable<ReturnType<typeof entries.get>>, typed: string | null): void {
  if (e.draftTold || typed === null) return
  e.draftSince ??= Date.now()
  if (Date.now() - e.draftSince < DRAFT_TELL_MS) return
  e.draftTold = true
  const ago = (at: number | undefined) => (at === undefined ? 'never' : `${Math.round((Date.now() - at) / 1000)} s ago`)
  const facts = [
    `${e.status}`,
    `${typed.length} characters`,
    typed.trimStart().startsWith('[Oyakata:') ? 'starts as the app\'s own message' : goOnInBox(typed) ? 'is the request to go on' : 'not the app\'s own words',
    `last keys in the terminal ${ago(lastInputAt.get(id))}`,
    `last Enter of the app on a leftover ${ago(leftoverEnterAt.get(id))}`,
    `last message typed by the app ${ago(ownMailInputAt.get(id))}`,
    mailHolds.has(id) ? 'a send is under way' : 'no send under way',
    intoTurnPending.has(id) ? 'a message typed into a turn is pending' : 'none typed into a turn',
    e.claudeDraftEdited ? 'box edited' : 'box not edited',
  ]
  console.warn(`${FOR_THE_LOG}Held mail found words in the input box of ${id} for ${Math.round((Date.now() - e.draftSince) / 1000)} s (${facts.join('; ')}). Box, words hidden: ${JSON.stringify(screenShape([typed]))}`)
}

/**
 * Why the agent cannot take a message from another session now; null when it can (see typeMail).
 * `midTurn`: into the turn under way, only Claude Code in a terminal at work: 'not-at-rest' says it
 * is not (its turn over, a question of its own asked).
 */
export function mailNotNow(sessionId: string, vendor: string, midTurn = false, pressed = false): MailNotNow | null {
  const e = entries.get(sessionId)
  if (!e || !(midTurn ? e.status === 'working' && vendor === 'claude' && !e.stream : ['waiting', 'running', 'quiet', 'background'].includes(e.status))) return 'not-at-rest'
  // Not for a button the person presses: what they typed just before shows on the screen by then,
  // and the Enter the app itself sends (a sign-in's command) counts as input too.
  if (!pressed && inputWithin(sessionId, MAIL_AFTER_INPUT_MS)) return 'typing'
  if (composing.has(sessionId)) return 'composing'
  if (blocksMail(sessionId)) return 'first-message'
  if (e.stream) return null
  if (!e.drawing?.opened || replaying(e.drawing)) return 'drawing'
  const hasInputBox = vendor === 'claude' || vendor === 'codex'
  const lines = screenLines(sessionId, 40, { currentScreen: hasInputBox })
  if (!lines.some((line) => line.trim())) return 'drawing'
  if (selectorOpen(lines)) return 'menu'
  if (hasInputBox) {
    const text = screenLines(sessionId, 40, { currentScreen: true, withoutDim: true })
    let empty: boolean | null
    if (vendor === 'claude') {
      const cancelAt = e.drawing.claudeDraftCancelAt
      const redrawnAfterCancel = cancelAt !== undefined && (outputAt.get(sessionId) ?? 0) > cancelAt
      empty = claudeInputEmpty(text, (!e.claudeDraftEdited || redrawnAfterCancel) && claudeCursorAtPromptStart(e.drawing))
      if (empty && (redrawnAfterCancel || claudeInputTyped(text) === '')) {
        e.claudeDraftEdited = undefined
        e.claudeEnterPending = undefined
        e.drawing.claudeDraftCancelAt = undefined
      }
    } else {
      empty = codexInputEmpty(text, lines)
    }
    if (empty === false && vendor === 'claude') {
      const typed = claudeInputTyped(text)
      leftoverAppWords(sessionId, e, typed)
      tellDraft(sessionId, e, typed)
    }
    if (empty !== true) return empty === false ? 'draft' : 'no-input-box'
  }
  // At work, its screen never keeps still (what it is doing is drawn as it goes): its empty box will do.
  if (midTurn) return null
  const settle = vendor === 'claude' ? PROMPT_SETTLE_MS : READY_AFTER_QUIET_MS
  if (Date.now() - (outputAt.get(sessionId) ?? 0) < settle) return 'changing'
  return null
}
