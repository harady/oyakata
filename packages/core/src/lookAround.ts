// A bot looking around: at the hours the person chose, its agent is run once with tools that only
// read (Claude Code: Read, Grep and Glob, in its folders alone), given what the app gathered for it,
// and answers with at most three suggestions in a set form. The app makes each a suggested item
// (items.ts), left alone until the person takes it up. An answer in any other form is dropped.
//
// What it is given and may do is fixed here; the main process runs it (main/lookAround.ts).

import type { BotLookAround } from './bots.ts'
import { ITEM_LIMITS } from './items.ts'

/** At most this many suggestions are taken from one look. */
export const LOOK_AROUND_SUGGESTIONS_MAX = 3

/** Whether a look is due now: an hour it looks at (on a weekday, when only those), not looked at yet in this hour. */
export function lookAroundDue(look: BotLookAround | undefined, lastAt: number | undefined, now: number): boolean {
  if (!look) return false
  const d = new Date(now)
  if (!look.hours.includes(d.getHours())) return false
  if (look.weekdaysOnly && (d.getDay() === 0 || d.getDay() === 6)) return false
  if (lastAt === undefined) return true
  const was = new Date(lastAt)
  return !(was.getFullYear() === d.getFullYear() && was.getMonth() === d.getMonth() && was.getDate() === d.getDate() && was.getHours() === d.getHours())
}

/**
 * When the next look is, as the start of its hour: the first later hour it looks at (on a weekday, when only those),
 * within a week. Undefined when it does not look around, has no hour to look at, or its look is due in this hour already.
 */
export function nextLookAt(look: BotLookAround | undefined, lastAt: number | undefined, now: number): number | undefined {
  if (!look || lookAroundDue(look, lastAt, now)) return undefined
  const hour = new Date(now)
  hour.setMinutes(0, 0, 0)
  for (let ahead = 1; ahead <= 24 * 8; ahead++) {
    const at = new Date(hour.getFullYear(), hour.getMonth(), hour.getDate(), hour.getHours() + ahead).getTime()
    if (lookAroundDue(look, undefined, at)) return at
  }
  return undefined
}

/**
 * How Claude Code is run to look around, its words given on its input: only the tools that read,
 * only in `folders` (and the bot's own folder, where it runs), with no settings, hooks, MCP servers
 * or slash commands of the folders or the user, nothing kept of the conversation, and its answer as JSON.
 */
export function lookAroundArgs(folders: readonly string[]): string[] {
  return [
    '-p',
    '--tools', 'Read,Grep,Glob',
    '--permission-mode', 'dontAsk',
    ...folders.flatMap((f) => ['--add-dir', f]),
    '--strict-mcp-config',
    '--setting-sources', '',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--output-format', 'json',
  ]
}

export interface LookAroundInput {
  name: string
  role: string
  /** What the person asked it to look at. */
  focus: string
  /** Its open items, so it suggests none of them again. */
  items: { n: number; title: string; state: string }[]
  /** Its memory (MEMORY.md), as it is. */
  memory?: string
  /** What else the app gathered: its sessions' last answers, recent commits and the like. */
  notes?: string
}

/** The words a look is given. */
export function lookAroundPrompt(input: LookAroundInput): string {
  const items = input.items.length ? input.items.map((i) => `- #${i.n} (${i.state}) ${i.title}`).join('\n') : '(none)'
  return [
    `You are ${input.name}, a bot in Oyakata, looking around for work nobody has asked for yet. You may only read; nothing you do here changes anything.`,
    `Your role:\n${input.role.trim() || '(none given)'}`,
    `What to look at:\n${input.focus.trim() || '(anything in your role)'}`,
    `Your open items (suggest none of these again):\n${items}`,
    ...(input.memory?.trim() ? [`Your memory:\n${input.memory.trim()}`] : []),
    ...(input.notes?.trim() ? [`Gathered for you:\n${input.notes.trim()}`] : []),
    [
      `Read what you need in your folders. Then answer with JSON only, nothing before or after it:`,
      `{"suggestions":[{"title":"<under 120 characters>","why":"<why it is worth doing, under 500 characters>","ask":"<what you would do, as you would be asked to, under 500 characters>"}]}`,
      `At most ${LOOK_AROUND_SUGGESTIONS_MAX} suggestions, only ones worth the person's time; none is a fine answer: {"suggestions":[]}.`,
    ].join('\n'),
  ].join('\n\n')
}

export interface LookAroundSuggestion {
  title: string
  why: string
  ask: string
}

/**
 * The suggestions in what Claude Code printed (its JSON, whose result is the answer); null when the
 * answer is not in the set form, which is then dropped. Each is kept within the limits of an item.
 */
export function parseLookAroundReply(printed: string): LookAroundSuggestion[] | null {
  let result: unknown
  try {
    const out = JSON.parse(printed) as { is_error?: unknown; result?: unknown }
    if (out.is_error === true || typeof out.result !== 'string') return null
    result = out.result
  } catch {
    return null
  }
  // The JSON alone, or fenced as code: nothing else around it.
  const answer = (result as string).trim().replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/, '$1').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(answer)
  } catch {
    return null
  }
  const list = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as { suggestions?: unknown }).suggestions : undefined
  if (!Array.isArray(list) || list.length > LOOK_AROUND_SUGGESTIONS_MAX) return null
  const out: LookAroundSuggestion[] = []
  for (const s of list) {
    if (!s || typeof s !== 'object') return null
    const { title, why, ask } = s as Record<string, unknown>
    if (typeof title !== 'string' || typeof why !== 'string' || typeof ask !== 'string') return null
    const t = title.replace(/\s+/g, ' ').trim()
    // Measured as items measure them (items.ts), so a suggestion taken here is one an item can keep whole.
    if (!t || !why.trim() || !ask.trim() || t.length > ITEM_LIMITS.title || why.trim().length > ITEM_LIMITS.goal || ask.trim().length > ITEM_LIMITS.goal) return null
    out.push({ title: t, why: why.trim(), ask: ask.trim() })
  }
  return out
}
