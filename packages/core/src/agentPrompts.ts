// Answering an agent's own prompts from the chat: Claude Code's questions
// (AskUserQuestion) and its plan approval (ExitPlanMode). The terminal shows
// these as selectors; the chat answers by pressing the keys a person would,
// so the agent sees an ordinary answer.
//
// The keys, checked against Claude Code: in a single-choice question, an
// option's number picks it and moves on; the number after the options is
// "Type something", which takes text and Enter; in a multiple-choice
// question numbers toggle options and the right arrow moves on; a prompt of
// several questions, or one multiple-choice question, ends on a Submit tab
// that Enter confirms. The plan approval is a numbered list read off the
// screen, as its wording follows the user's settings.

export interface AskOption {
  label: string
  description?: string
}

export interface AskQuestion {
  question: string
  /** A short title Claude Code shows above the question. */
  header?: string
  options: AskOption[]
  multiSelect: boolean
}

/** The chosen options (by index) and any text of the user's own. */
export interface AskSelection {
  indices: number[]
  other?: string
}

/** One step typed into the terminal: keys as they are, or text pasted. */
export type KeyStep = { raw: string } | { text: string }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** The questions in an AskUserQuestion's input; ones without options are left out. */
export function parseAskQuestions(input: unknown): AskQuestion[] {
  const list = isRecord(input) && Array.isArray(input.questions) ? input.questions : []
  return list.filter(isRecord).flatMap((q) => {
    const options = (Array.isArray(q.options) ? q.options : [])
      .filter(isRecord)
      .map((o) => ({ label: str(o.label), ...(str(o.description) ? { description: str(o.description) } : {}) }))
      .filter((o) => o.label)
    if (!str(q.question) || !options.length) return []
    return [{ question: str(q.question), ...(str(q.header) ? { header: str(q.header) } : {}), options, multiSelect: q.multiSelect === true }]
  })
}

const ENTER = '\r'
const NEXT_TAB = '\x1b[C'

/** The keys that answer the questions with these selections. */
export function askAnswerKeys(questions: readonly AskQuestion[], selections: readonly AskSelection[]): KeyStep[] {
  const steps: KeyStep[] = []
  questions.forEach((q, i) => {
    const sel = selections[i] ?? { indices: [] }
    const other = (sel.other ?? '').trim()
    const typeSomething = String(q.options.length + 1)
    if (q.multiSelect) {
      for (const index of sel.indices) steps.push({ raw: String(index + 1) })
      if (other) steps.push({ raw: typeSomething }, { text: other }, { raw: ENTER })
      // A multiple-choice question never moves on by itself.
      steps.push({ raw: NEXT_TAB })
    } else if (other) {
      // Chosen labels and the user's words go together as one typed answer.
      const labels = sel.indices.map((index) => q.options[index]?.label).filter(Boolean)
      steps.push({ raw: typeSomething }, { text: [...labels, other].join(', ') }, { raw: ENTER })
    } else if (sel.indices.length) {
      steps.push({ raw: String((sel.indices[0] ?? 0) + 1) })
    } else if (questions.length > 1) {
      steps.push({ raw: NEXT_TAB })
    }
  })
  const endsOnSubmit = questions.length > 1 || (questions.length === 1 && questions[0]?.multiSelect === true)
  if (endsOnSubmit && steps.length) steps.push({ raw: ENTER })
  return steps
}

/**
 * The numbered choices a selector shows at the bottom of the terminal, such
 * as the plan approval's "1. Yes, and use auto mode". Read from the last
 * lines of the screen; empty when none are showing.
 */
export function screenChoices(lines: readonly string[]): { number: number; label: string }[] {
  const items: { number: number; label: string }[] = []
  for (const line of lines.slice(-30)) {
    // Several choices can share a line when the terminal is narrow.
    for (const m of line.matchAll(/(?:^|\s)(?:❯\s*)?(\d)\.\s+(.+?)(?=\s{2,}\d\.\s|\s+(?:❯\s*)?\d\.\s|$)/g)) {
      const label = (m[2] ?? '').trim()
      if (label) items.push({ number: Number(m[1]), label })
    }
  }
  // The selector is the last run that counts up from 1; a numbered list above it (the plan's
  // own steps, an earlier question) is not.
  const start = items.map((c) => c.number).lastIndexOf(1)
  if (start < 0) return []
  const out: { number: number; label: string }[] = []
  for (const c of items.slice(start)) {
    if (c.number !== out.length + 1) break
    out.push(c)
  }
  return out
}

export interface CodexModelSwitchMenu {
  title: string
  question: string
  options: { number: number; label: string; description: string }[]
}

/**
 * Codex's rate-limit model switch picker. Its numbers accept the options immediately. Other
 * selectors may use different keys or require confirmation, so leave those to the terminal.
 */
export function codexModelSwitchMenu(lines: readonly string[]): CodexModelSwitchMenu | null {
  if (lines.findLast((line) => line.trim())?.trim() !== 'enter select · esc back') return null
  const screen = lines.filter((line) => line.trim())
  const title = 'Approaching rate limits'
  const start = screen.findLastIndex((line) => line.trim() === title)
  if (start < 0 || screen.length - start > 14) return null
  const question = screen[start + 1]?.trim() ?? ''
  const model = /^Switch to ([\w.-]+) for lower credit usage\?$/.exec(question)?.[1]
  if (!model) return null
  const labels = [`Switch to ${model}`, 'Keep current model', 'Keep current model (never show again)']
  const options: CodexModelSwitchMenu['options'] = []
  let selected = 0
  for (const line of screen.slice(start + 2, -1)) {
    const row = /^\s*([›❯]\s+)?([1-3])\.\s+(\S.*)$/.exec(line)
    if (row) {
      const number = Number(row[2])
      const [label = '', description = ''] = row[3]!.trim().split(/\s{2,}/, 2)
      if (number !== options.length + 1 || label !== labels[number - 1]) return null
      if (row[1]) selected++
      options.push({ number, label, description })
    } else {
      const option = options.at(-1)
      if (!option?.description || !/^\s{4,}\S/.test(line)) return null
      option.description += ` ${line.trim()}`
    }
  }
  return options.length === labels.length && selected === 1 ? { title, question, options } : null
}

/** A line of Claude Code's input box: the rule drawn above and below the prompt. */
const INPUT_RULE = /^\s*─{8,}\s*$/
/**
 * A rule of the input box as the screen reads it (Claude Code 2.1.332): bare, with the
 * conversation's name drawn into it once it has one ("──── docs-review"), or with the line
 * under the box joined to it (see `apartFromRules`).
 */
const BOX_RULE = /^\s*─{8,}(?:\s+[^─❯>\s][^❯>]*?)?\s*─*\s*$/
/** The box's prompt; not a menu's chosen row, as in "❯ 1. Default". */
const PROMPT = /^\s*[❯>](?!\s*\d+\.)/
/** The top rule of a box too tall for the screen: a short run of "─" and an up arrow, then a hint. */
const SCROLLED_RULE = /^\s*─{3,}\s+↑/
/**
 * Where Claude Code's input box is on the screen: the rows of its top and bottom rules, and how many
 * columns it takes (`cols` where it goes all the way across). Null where no box can be found.
 *
 * Something can be drawn beside it, on the same rows: its buddy sits there in fullscreen where a
 * terminal is wide enough (Claude Code 2.1.348; at 80 columns it is a line above the box). The box
 * then stops short of the right edge, and read to the edge the picture would count as words in it.
 *
 * `rows` are the screen's rows one by one, each with one character for each column.
 */
export function claudeBoxRows(rows: readonly string[], cols: number): { top: number; under: number; width: number } | null {
  const under = rows.findLastIndex((row) => row.startsWith('────────'))
  // A rule that goes on in the next row was drawn in a wider terminal: the screen is about to be drawn anew.
  if (under < 0 || rows[under + 1]?.startsWith('─')) return null
  const rule = /^─+/.exec(rows[under]!)![0].length
  const width = rule > cols - 3 ? cols : rule
  // Where the box stops short, both its rules end at the same column, with a gap after the box all
  // the way down: a rule with words in it, or a line of an answer, has no such box above it.
  const touched = (row: string) => row.slice(width, width + 2).trim() !== ''
  for (let top = under - 1; top >= 0 && !touched(rows[top + 1]!); top--) {
    const row = rows[top]!
    if (!row.startsWith('────────') && !SCROLLED_RULE.test(row)) continue
    if (touched(row) || (width < cols && row[width - 1] !== '─')) return null
    return SCROLLED_RULE.test(row) || PROMPT.test(rows[top + 1]!) ? { top, under, width } : null
  }
  return null
}

const RULE_THEN_PROMPT = /^(\s*─{8,}[^❯>]*?)(\s*[❯>].*)$/

/**
 * The screen's lines with the box's prompt on a line of its own. Claude Code draws its input
 * box's rules the full width of the terminal, so the line after one counts as its continuation
 * and a screen that joins wrapped lines reads "────…❯" as one line.
 */
function apartFromRules(lines: readonly string[]): string[] {
  return lines.flatMap((l) => {
    const m = RULE_THEN_PROMPT.exec(l)
    return m && BOX_RULE.test(m[1]!) ? [m[1]!, m[2]!] : [l]
  })
}

/** Whether the bottom of the screen shows Claude Code's input box: a rule, then its prompt. */
function inputBoxShown(bottom: readonly string[]): boolean {
  return bottom.some((l, i) => BOX_RULE.test(l) && PROMPT.test(bottom[i + 1] ?? ''))
}
/**
 * The hint a selector shows on its last lines, its keys parted by "·": Claude Code's
 * "Enter to select · Esc to close" ("enter to hatch · …" where its buddy is picked), Codex's
 * "enter continue · esc back". Only keys that answer or leave a selector count: "esc to
 * interrupt" is a turn being worked on.
 */
const SELECTOR_KEY = /\b(?:esc|enter)\b(?:\s+to)?\s+(?:cancel|close|go back|back|exit|select|confirm|save|continue|hatch|skip)\b/i

/**
 * A screen that waits with no list to pick from, and takes in what is typed: "Press Enter to
 * continue" alone on its line (after a short sentence, as once signed in), or the sign-in
 * code's prompt. The whole line, so that an answer that mentions the keys does not count.
 */
const WAITS_ON_LINE = /^\W*(?:[\w' ]{0,60}[.!]\s+)?press\s+(?:enter|return)\s+to\s+(?:continue|retry)\s*(?:…|\.{1,3})?\s*$|^\s*paste\s+code\s+here\s+if\s+prompted\s*>/i

/**
 * The last line of a dialog that names no other key, as Claude Code's choice of how to sign
 * in ("Esc to cancel" on its own).
 */
const ONLY_ESC = /^\s*esc\s+to\s+cancel\s*$/i

/**
 * Whether the agent is waiting for the user to pick from a selector of its own in the
 * terminal (a command's menu such as /model or /chrome, a dialog such as trusting a
 * folder): something the chat cannot show, and that would take in a message sent meanwhile.
 * Read off the bottom of the screen: a selector's hint on its last lines, and no input box
 * there, since the agent draws its input box only while no selector is open. A message the
 * user sent (Claude Code draws it as "❯ text") or an answer that mentions such keys sits
 * above the input box, so neither counts.
 */
export function selectorOpen(lines: readonly string[]): boolean {
  const bottom = lines.filter((l) => l.trim()).slice(-8)
  // A screen that ends so has no input box under it, whatever rules it draws above.
  if (ONLY_ESC.test(bottom.at(-1) ?? '') || bottom.slice(-2).some((l) => WAITS_ON_LINE.test(l))) return true
  // A selector drawn under a rule of its own, as Claude Code 2.1.357 asks whether to trust a folder:
  // the rule is not the input box's, as no prompt comes right after it and there is no box.
  const rule = bottom.findLastIndex((l) => INPUT_RULE.test(l))
  if (rule >= 0 && !PROMPT.test(bottom[rule + 1] ?? '') && !inputBoxShown(apartFromRules(bottom)) && bottom.slice(rule + 1).slice(-2).some((l) => l.includes('·') && SELECTOR_KEY.test(l))) return true
  if (bottom.some((l) => INPUT_RULE.test(l)) || inputBoxShown(apartFromRules(bottom))) return false
  return bottom.slice(-4).some((l) => l.includes('·') && SELECTOR_KEY.test(l))
}

/** Codex reserves the first column for its prompt; text on later composer rows is indented. */
const CODEX_PROMPT = /^›(?:\s|$)/

/**
 * Reads the live screen without faint text and as drawn. An empty composer shows a faint example.
 * Without that evidence, any text below a bare prompt may be a continuation of the draft.
 */
export function codexInputEmpty(lines: readonly string[], drawn: readonly string[]): boolean | null {
  const at = lines.findLastIndex((line) => CODEX_PROMPT.test(line))
  const prompt = lines[at]
  if (prompt === undefined || /^›\s*\d+\./.test(prompt)) return null
  if (prompt.trimEnd() !== '›') return false
  const drawnPrompt = drawn.findLast((line) => CODEX_PROMPT.test(line))
  if (drawnPrompt !== undefined && drawnPrompt.trimEnd() !== '›') return true
  return !lines.slice(at + 1).some((line) => line.trim())
}

/**
 * Whether text is pasted into an agent's terminal: nothing is being picked from, and Claude Code
 * and Codex show their input box, with a draft or without.
 * `words` leaves out faint text, `drawn` is the screen as drawn. A box that begins with a number
 * and a dot is taken for a list of choices.
 */
export function inputBoxOpen(vendor: string, words: readonly string[], drawn: readonly string[]): boolean {
  if (selectorOpen(drawn)) return false
  if (vendor === 'codex') return codexInputEmpty(words, drawn) !== null
  if (vendor !== 'claude') return true
  const typed = claudeInputTyped(words)
  return typed !== null && !/^\d+\./.test(typed)
}

/**
 * Whether Claude Code's input box at the bottom of the screen is empty: nothing typed
 * after its "❯" between the two rules. `lines` must leave out faint text, as the box
 * shows a faint example while empty. Null when no input box can be found there (a
 * selector, a dialog, output still coming), so nothing should be typed.
 */
export function claudeInputEmpty(lines: readonly string[], plainExampleAtStart = false): boolean | null {
  const typed = claudeInputTyped(lines, plainExampleAtStart)
  return typed === null ? null : typed === ''
}

/**
 * What is typed in Claude Code's input box at the bottom of the screen, its lines joined ('' when
 * empty), read as claudeInputEmpty reads it; null when no input box can be found there. When the
 * caller sees the cursor before an unedited box's content, its unstyled example is empty too.
 */
export function claudeInputTyped(lines: readonly string[], plainExampleAtStart = false): string | null {
  const bottom = apartFromRules(lines).filter((l) => l.trim()).slice(-12)
  const rules = bottom.flatMap((l, i) => (BOX_RULE.test(l) || SCROLLED_RULE.test(l) ? [i] : []))
  if (rules.length < 2) return null
  const [top, under] = rules.slice(-2) as [number, number]
  const inside = bottom.slice(top + 1, under)
  const first = inside[0]
  // A box with more lines than the screen has rows draws "↑ …" in its top rule and scrolls its
  // first lines, the "❯" among them, out of view. What is left of it is words that were not sent.
  if (SCROLLED_RULE.test(bottom[top]!)) return inside.join('').trim() || null
  if (!first || !/^\s*[❯>]/.test(first)) return null
  const typed = [first.replace(/^\s*[❯>]/, ''), ...inside.slice(1)].join('').trim()
  if (plainExampleAtStart && inside.length === 1 && /^Try "[^"]+"$/.test(typed)) return ''
  return typed
}

/**
 * Whether Claude Code holds a permission prompt or a question back until the words in its input box
 * are sent or cleared, as it says just above the box (2.1.339). Enter then sends those words and
 * answers nothing. A narrow terminal wraps the line.
 */
export function claudeAsksAfterBox(lines: readonly string[]): boolean {
  const bottom = apartFromRules(lines).filter((l) => l.trim()).slice(-16)
  const top = bottom.flatMap((l, i) => (BOX_RULE.test(l) || SCROLLED_RULE.test(l) ? [i] : [])).at(-2)
  if (top === undefined) return false
  return bottom.slice(Math.max(0, top - 3), top).join('').replace(/\s+/g, '').includes('Sendorclearyourmessagetoanswer')
}

/**
 * The bottom of a screen with its words hidden, for the log: where an input box was looked for and
 * not found, what was there instead. Its last `count` lines that are not empty, each letter and
 * digit an "x", and long runs (of a rule's "─", of x, of spaces) as the character and how many;
 * the marks the box is read by ("─", "❯", ">") and other signs left as they are.
 */
export function screenShape(lines: readonly string[], count = 14): string[] {
  return lines
    .filter((l) => l.trim())
    .slice(-count)
    .map((l) =>
      l
        .trimEnd()
        .replace(/[\p{L}\p{N}]/gu, 'x')
        .replace(/(─|x| )\1{3,}/g, (run, c: string) => `${c === ' ' ? '_' : c}×${[...run].length}`),
    )
}

/** The first row of Claude Code's input box, a command for the shell ("! ") among them. */
const DRAFT_ROW = /^\s*[❯>!]/

/**
 * Whether words wait unsent in the input box of Claude Code or Codex, read off the whole screen as
 * claudeInputEmpty and codexInputEmpty take it: asked before an agent at rest is stopped, as they
 * would go with it. So a box of any height is read, whatever is listed under it, and words that begin
 * with a number are told from a menu by the keys a menu names under it. False only for a box seen
 * empty, or a menu in its place; null when neither is found.
 */
export function draftShown(vendor: 'claude' | 'codex', words: readonly string[], drawn: readonly string[], plainExampleAtStart = false): boolean | null {
  if (vendor === 'codex') {
    const empty = codexInputEmpty(words, drawn)
    if (empty !== null) return !empty
    if (selectorOpen(drawn) || SELECTOR_KEY.test(drawn.findLast((l) => l.trim()) ?? '')) return false
    return words.some((l) => CODEX_PROMPT.test(l)) ? true : null
  }
  const rows = apartFromRules(words).filter((l) => l.trim())
  const under = rows.findLastIndex((l) => BOX_RULE.test(l))
  const menu = selectorOpen(drawn)
  for (let top = under - 1; top >= 0; top--) {
    const inside = rows.slice(top + 1, under)
    if (SCROLLED_RULE.test(rows[top]!)) return inside.length > 0
    if (!BOX_RULE.test(rows[top]!) || !DRAFT_ROW.test(inside[0] ?? '')) continue
    if (menu && !PROMPT.test(inside[0]!)) break
    const typed = [inside[0]!.replace(DRAFT_ROW, ''), ...inside.slice(1)].join('').trim()
    return typed !== '' && !(plainExampleAtStart && inside.length === 1 && /^Try "[^"]+"$/.test(typed))
  }
  return menu ? false : null
}

/** What Claude Code shows in its input box for a long paste, in place of its words. */
const PASTE_STAND_IN = /^\[Pasted text #\d+(?: \+\d+ lines?)?\]$/

/**
 * Whether Claude Code's input box, as claudeInputTyped reads it, holds just this pasted text: its
 * words (spaces left out, as the box wraps them at its width), or what Claude Code shows in their
 * place for a long paste ("[Pasted text #1 +3 lines]", checked against Claude Code 2.1.334).
 */
export function claudeInputHolds(typed: string, pasted: string): boolean {
  const words = (text: string) => text.replace(/\s+/g, '')
  const box = typed.trim()
  if (box === '') return false
  if (words(box) === words(pasted) || PASTE_STAND_IN.test(box)) return true
  // A message too long for the screen has its first lines scrolled out of view (see claudeInputTyped):
  // what is left is the end of it.
  return words(box).length >= SCROLLED_TAIL_MIN && words(pasted).endsWith(words(box))
}

/** The fewest characters of a message's end that count as the message when its start is scrolled away. */
const SCROLLED_TAIL_MIN = 20

/** The plan approval's choice that sends Claude Code back to planning with the user's words. */
export function isFeedbackChoice(label: string): boolean {
  return /tell claude what to change|keep planning|no,/i.test(label)
}
