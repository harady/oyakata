// A bot's memory (MEMORY.md) tidied now and then. A bot only adds lines, so the more it is used the
// more every conversation has to read. Once a day in the small hours its agent is run with no tools,
// given the entries numbered, and answers with instructions only: merge entries (one is kept as it is,
// the others go), retire some, or move some into a topic file (memory/<topic>.md, leaving a pointer).
// It never writes the words of the memory: what stays is what the bot wrote. At most a quarter of the
// entries go in one run, and an answer in any other form, or asking for more, is dropped whole.
//
// What it is given and may do is fixed here; the main process runs it (main/memoryTidy.ts).

/** Not run while the memory has fewer entries than this. */
export const MEMORY_TIDY_MIN_ENTRIES = 40
/** The hours (local) it may run in: 3:00 to 7:59. */
export const MEMORY_TIDY_HOURS = [3, 4, 5, 6, 7] as const
/** Backups of the memory kept before each tidy. */
export const MEMORY_TIDY_KEPT = 10
/** Where the backups go, in the bot's folder. */
export const MEMORY_TIDY_HISTORY = 'memory/.history'

const ENTRY = /^\s*-\s+\S/

/** The memory's entries: the bullet lines, in order, with where each is among all the lines. */
export function memoryEntries(text: string): { line: number; text: string }[] {
  return text.split('\n').flatMap((text, line) => (ENTRY.test(text) ? [{ line, text: text.replace(/\r$/, '') }] : []))
}

/** Whether it is the small hours of a day it was not looked at on yet. */
export function memoryTidyHour(now: number, lastAt: number | undefined): boolean {
  const d = new Date(now)
  if (!(MEMORY_TIDY_HOURS as readonly number[]).includes(d.getHours())) return false
  if (lastAt === undefined) return true
  const was = new Date(lastAt)
  return !(was.getFullYear() === d.getFullYear() && was.getMonth() === d.getMonth() && was.getDate() === d.getDate())
}

/** Whether a tidy is due: in the small hours, not tidied yet on this day, and enough entries to be worth it. */
export function memoryTidyDue(now: number, lastAt: number | undefined, entries: number): boolean {
  return entries >= MEMORY_TIDY_MIN_ENTRIES && memoryTidyHour(now, lastAt)
}

/** How Claude Code is run to tidy: no tools at all, no settings, hooks, MCP servers or slash commands, nothing kept, its answer as JSON. */
export function memoryTidyArgs(): string[] {
  return ['-p', '--tools', '', '--permission-mode', 'dontAsk', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--output-format', 'json']
}

/** The words a tidy is given. */
export function memoryTidyPrompt(name: string, entries: readonly { text: string }[]): string {
  const max = Math.floor(entries.length / 4)
  return [
    `You are ${name}, a bot in Oyakata, tidying your own memory file. Below are its entries, numbered. You have no tools and cannot change anything: you only say what to do, and the app does it without rewriting any entry.`,
    entries.map((e, i) => `${i + 1}. ${e.text.replace(/^\s*-\s+/, '')}`).join('\n'),
    [
      `Answer with JSON only, nothing before or after it:`,
      `{"actions":[{"do":"merge","keep":3,"drop":[4,7]},{"do":"retire","lines":[9]},{"do":"move","topic":"deploy","lines":[10,11]}]}`,
      `- merge: entries that say the same thing; "keep" is the one that stays as it is, "drop" the others, which go.`,
      `- retire: entries that are out of date or no longer matter; they go.`,
      `- move: entries about one topic that need not be read every time; they move to a file for that topic ("topic": lowercase letters, digits and hyphens, under 40 characters), and one line pointing to it stays.`,
      `Use each entry number once at most. Together the entries that go or move must be at most ${max}; asking for more drops the whole answer. Nothing to do is a fine answer: {"actions":[]}.`,
    ].join('\n'),
  ].join('\n\n')
}

export type TidyAction =
  | { do: 'merge'; keep: number; drop: number[] }
  | { do: 'retire'; lines: number[] }
  | { do: 'move'; topic: string; lines: number[] }

/** The actions in what Claude Code printed (its JSON, whose result is the answer); null when it is not in the set form. */
export function parseMemoryTidyReply(printed: string): TidyAction[] | null {
  let result: unknown
  try {
    const out = JSON.parse(printed) as { is_error?: unknown; result?: unknown }
    if (out.is_error === true || typeof out.result !== 'string') return null
    result = out.result
  } catch {
    return null
  }
  const answer = (result as string).trim().replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/, '$1').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(answer)
  } catch {
    return null
  }
  const list = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as { actions?: unknown }).actions : undefined
  if (!Array.isArray(list) || list.length > 100) return null
  const numbers = (v: unknown): number[] | null => (Array.isArray(v) && v.length > 0 && v.length <= 100 && v.every((n) => Number.isInteger(n) && n >= 1) ? (v as number[]) : null)
  const out: TidyAction[] = []
  for (const a of list) {
    if (!a || typeof a !== 'object') return null
    const x = a as Record<string, unknown>
    if (x.do === 'merge') {
      const drop = numbers(x.drop)
      if (!drop || !Number.isInteger(x.keep) || (x.keep as number) < 1) return null
      out.push({ do: 'merge', keep: x.keep as number, drop })
    } else if (x.do === 'retire') {
      const lines = numbers(x.lines)
      if (!lines) return null
      out.push({ do: 'retire', lines })
    } else if (x.do === 'move') {
      const lines = numbers(x.lines)
      if (!lines || typeof x.topic !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(x.topic)) return null
      out.push({ do: 'move', topic: x.topic, lines })
    } else return null
  }
  return out
}

export interface TidyPlan {
  /** MEMORY.md after the tidy. */
  text: string
  /** What goes to each topic file, as the entries are written. */
  moved: Record<string, string[]>
  /** How many entries went or moved. */
  removed: number
}

/**
 * The memory after the actions, or null when they cannot be taken as they are: a number that is
 * no entry, one used twice, more than a quarter of the entries going, or nothing to do. Only
 * whole entries go or move; none is changed, and a pointer to a topic file is the one line added
 * (unless the memory already names that file).
 */
export function planMemoryTidy(text: string, actions: readonly TidyAction[]): TidyPlan | null {
  const entries = memoryEntries(text)
  const used = new Set<number>()
  const take = (n: number): boolean => {
    if (n > entries.length || used.has(n)) return false
    used.add(n)
    return true
  }
  const gone = new Set<number>()
  const moved: Record<string, number[]> = {}
  for (const a of actions) {
    if (a.do === 'merge') {
      if (!take(a.keep) || !a.drop.every(take)) return null
      for (const n of a.drop) gone.add(n)
    } else if (a.do === 'retire') {
      if (!a.lines.every(take)) return null
      for (const n of a.lines) gone.add(n)
    } else {
      if (!a.lines.every(take)) return null
      moved[a.topic] = [...(moved[a.topic] ?? []), ...a.lines]
    }
  }
  const goingOut = gone.size + Object.values(moved).reduce((n, l) => n + l.length, 0)
  if (!goingOut || goingOut > Math.floor(entries.length / 4)) return null
  const lines = text.split('\n')
  const out = new Map<number, string | null>()
  for (const n of gone) out.set(entries[n - 1]!.line, null)
  const movedTexts: Record<string, string[]> = {}
  for (const [topic, numbersOf] of Object.entries(moved)) {
    const sorted = [...numbersOf].sort((a, b) => a - b)
    movedTexts[topic] = sorted.map((n) => entries[n - 1]!.text)
    const pointer = text.includes(`memory/${topic}.md`) ? null : `- More on ${topic} is in memory/${topic}.md`
    sorted.forEach((n, i) => out.set(entries[n - 1]!.line, i === 0 ? pointer : null))
  }
  const kept = lines.flatMap((l, i) => (out.has(i) ? (out.get(i) === null ? [] : [out.get(i)!]) : [l]))
  return { text: kept.join('\n'), moved: movedTexts, removed: goingOut }
}
