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

/** How far a line is indented (a tab counts as four). */
function indentOf(line: string): number {
  return (line.match(/^[ \t]*/)?.[0] ?? '').replace(/\t/g, '    ').length
}

/**
 * The memory's entries, in order: a bullet line with every line under it that is indented deeper
 * (its continuation lines and nested bullets), up to a blank line or the next line at its own depth
 * or less. `line` is where it starts among all the lines, `lines` how many it takes, `text` all of them.
 */
export function memoryEntries(text: string): { line: number; lines: number; text: string }[] {
  const all = text.split('\n').map((l) => l.replace(/\r$/, ''))
  const out: { line: number; lines: number; text: string }[] = []
  for (let i = 0; i < all.length; i++) {
    if (!ENTRY.test(all[i]!)) continue
    const depth = indentOf(all[i]!)
    let end = i + 1
    while (end < all.length && all[end]!.trim() !== '' && indentOf(all[end]!) > depth) end++
    out.push({ line: i, lines: end - i, text: all.slice(i, end).join('\n') })
    i = end - 1
  }
  return out
}

/** Whether it is the small hours of a day it was not looked at on yet. */
export function memoryTidyHour(now: number, lastAt: number | undefined, hours: readonly number[] = MEMORY_TIDY_HOURS): boolean {
  const d = new Date(now)
  if (!hours.includes(d.getHours())) return false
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
    entries.map((e, i) => `${i + 1}. ${e.text.replace(/^\s*-\s+/, '').replace(/\n/g, '\n   ')}`).join('\n'),
    `An entry may have lines under it; they belong to it and go or move with it.`,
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
  // Every line of an entry that goes or moves goes with it, the lines under it too.
  const away = new Set<number>()
  const dropEntry = (n: number) => {
    const e = entries[n - 1]!
    for (let i = e.line; i < e.line + e.lines; i++) away.add(i)
  }
  for (const n of gone) dropEntry(n)
  for (const list of Object.values(moved)) for (const n of list) dropEntry(n)
  // A pointer is added unless the memory that is left already names the file (a line naming it may be going too).
  const left = lines.filter((_, i) => !away.has(i)).join('\n')
  const pointers = new Map<number, string>()
  const movedTexts: Record<string, string[]> = {}
  for (const [topic, numbersOf] of Object.entries(moved)) {
    const sorted = [...numbersOf].sort((a, b) => a - b)
    movedTexts[topic] = sorted.map((n) => entries[n - 1]!.text)
    if (!left.includes(`memory/${topic}.md`)) pointers.set(entries[sorted[0]! - 1]!.line, `- More on ${topic} is in memory/${topic}.md`)
  }
  const kept = lines.flatMap((l, i) => (pointers.has(i) ? [pointers.get(i)!] : away.has(i) ? [] : [l]))
  return { text: kept.join('\n'), moved: movedTexts, removed: goingOut }
}
