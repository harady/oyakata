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

/** Whether every question has an answer, so the chat's Submit can be pressed. */
export function askAnswered(questions: readonly AskQuestion[], selections: readonly AskSelection[]): boolean {
  return questions.every((_, i) => (selections[i]?.indices.length ?? 0) > 0 || Boolean(selections[i]?.other?.trim()))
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

/** A choice of a selector that names its own key, and the keystroke that picks it. */
export interface KeyedChoice {
  number: number
  label: string
  key: string
}

/**
 * The choices of Codex's approval prompt, such as "1. Yes, proceed (y)" and
 * "3. No, and tell Codex what to do differently (esc)". The key in brackets
 * is the one to press; a label cut off by a narrow terminal has lost it, and
 * its number picks it instead (Codex takes a number at once, with no Enter).
 */
export function keyedChoices(lines: readonly string[]): KeyedChoice[] {
  return screenChoices(lines).map((c) => {
    const m = /\s*\((esc|[a-z])\)\s*$/i.exec(c.label)
    if (!m) return { ...c, key: String(c.number) }
    const key = m[1]!.toLowerCase()
    return { number: c.number, label: c.label.slice(0, m.index).trim(), key: key === 'esc' ? '\x1b' : key }
  })
}

/** The plan approval's choice that sends Claude Code back to planning with the user's words. */
export function isFeedbackChoice(label: string): boolean {
  return /tell claude what to change|keep planning|no,/i.test(label)
}
