// The chat message box's pickers: `/` lists the agent's commands and skills,
// `@` lists the files of the session's folder. Pure functions: where a trigger
// is, what it is looking for, how a pick replaces it, and how items rank.

/** A command or skill the `/` picker offers. */
export interface CommandItem {
  /** The name without its slash, as typed: `compact`, `my-skill`. */
  name: string
  description?: string
  /** Where it comes from, shown beside it. */
  kind: 'command' | 'skill'
  /**
   * Sent on its own, it opens a screen of the agent's own (a picker or a
   * dialog) that the chat cannot show, so the pane switches to the terminal.
   */
  opensInTerminal?: boolean
}

/**
 * Built-in commands worth offering. The agents publish no list of their
 * commands, so this is a short, stable selection.
 */
const BUILT_IN: Readonly<Record<string, readonly CommandItem[]>> = {
  claude: [
    { name: 'clear', description: 'Start a new conversation', kind: 'command' },
    { name: 'compact', description: 'Summarize the conversation to free up context', kind: 'command' },
    { name: 'context', description: 'Show how much context is used', kind: 'command' },
    { name: 'init', description: 'Write a CLAUDE.md for this folder', kind: 'command' },
    { name: 'review', description: 'Review the current changes', kind: 'command' },
    { name: 'model', description: 'Choose the model', kind: 'command', opensInTerminal: true },
    { name: 'resume', description: 'Resume an earlier conversation', kind: 'command', opensInTerminal: true },
    { name: 'mcp', description: 'Manage MCP servers', kind: 'command', opensInTerminal: true },
    { name: 'chrome', description: 'Connect Claude Code to Chrome', kind: 'command', opensInTerminal: true },
    { name: 'help', description: 'Show the available commands', kind: 'command', opensInTerminal: true },
  ],
  codex: [
    { name: 'new', description: 'Start a new conversation', kind: 'command' },
    { name: 'compact', description: 'Summarize the conversation to free up context', kind: 'command' },
    { name: 'init', description: 'Write an AGENTS.md for this folder', kind: 'command' },
    { name: 'review', description: 'Review the current changes', kind: 'command', opensInTerminal: true },
    { name: 'diff', description: 'Show the changes', kind: 'command', opensInTerminal: true },
    { name: 'model', description: 'Choose the model and reasoning effort', kind: 'command', opensInTerminal: true },
    { name: 'status', description: 'Show the session and usage', kind: 'command', opensInTerminal: true },
    { name: 'mcp', description: 'List MCP tools', kind: 'command', opensInTerminal: true },
  ],
}

export function builtInCommands(vendor: string): readonly CommandItem[] {
  return BUILT_IN[vendor] ?? []
}

/**
 * The name and description in a skill's or command's front matter (the
 * `---` block at the top of SKILL.md or a command file). Null without one.
 */
export function readFrontMatter(text: string): { name?: string; description?: string } | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  if (!m) return null
  const out: { name?: string; description?: string } = {}
  for (const line of (m[1] ?? '').split(/\r?\n/)) {
    const kv = /^(name|description):\s*(.*)$/.exec(line)
    if (!kv) continue
    const value = (kv[2] ?? '').trim().replace(/^["']|["']$/g, '')
    if (value) out[kv[1] as 'name' | 'description'] = value
  }
  return out
}

export type PickerTrigger = { kind: 'command' | 'file'; query: string; start: number }

/**
 * The picker the text before the caret asks for: `/` at the very start (a
 * command or a skill) or after a space (a skill), `@` at the start or after a
 * space (a file). `start` is where the `/` or `@` is.
 */
export function pickerTrigger(before: string): PickerTrigger | null {
  const lead = /^\/([^\s/]*)$/.exec(before)
  if (lead) return { kind: 'command', query: lead[1] ?? '', start: 0 }
  const mid = /\s\/([^\s/]*)$/.exec(before)
  if (mid) return { kind: 'command', query: mid[1] ?? '', start: before.length - (mid[1] ?? '').length - 1 }
  const at = /(?:^|\s)@([^\s]*)$/.exec(before)
  if (at) return { kind: 'file', query: at[1] ?? '', start: before.length - (at[1] ?? '').length - 1 }
  return null
}

/**
 * The text after a pick: the trigger and what was typed after it (to the
 * next space) become the token and one space; the caret goes after them.
 */
export function applyPick(text: string, caret: number, trigger: PickerTrigger, token: string): { text: string; caret: number } {
  const rest = /^\S*/.exec(text.slice(caret))?.[0] ?? ''
  let end = caret + rest.length
  if (text[end] === ' ') end += 1
  const head = `${text.slice(0, trigger.start)}${token} `
  return { text: head + text.slice(end), caret: head.length }
}

/** Commands and skills matching what was typed: names that start with it first, then names that contain it. */
export function rankCommands(items: readonly CommandItem[], query: string, limit = 50): CommandItem[] {
  const q = query.toLowerCase()
  const score = (item: CommandItem) => {
    const name = item.name.toLowerCase()
    if (!q) return 1
    if (name.startsWith(q)) return 0
    if (name.includes(q)) return 1
    return (item.description ?? '').toLowerCase().includes(q) ? 2 : -1
  }
  return items
    .map((item) => ({ item, s: score(item) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s || a.item.name.localeCompare(b.item.name))
    .slice(0, limit)
    .map((x) => x.item)
}

/**
 * Files matching what was typed, as paths relative to the folder: the file's
 * own name starting with it first, then its name containing it, then any
 * part of its path; shorter paths first within each.
 */
export function rankFiles(paths: readonly string[], query: string, limit = 50): string[] {
  const q = query.toLowerCase().replace(/\\/g, '/')
  const score = (path: string) => {
    if (!q) return 0
    const p = path.toLowerCase()
    const base = p.slice(p.lastIndexOf('/') + 1)
    if (base.startsWith(q)) return 0
    if (base.includes(q)) return 1
    return p.includes(q) ? 2 : -1
  }
  return paths
    .map((path) => ({ path, s: score(path) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s || a.path.length - b.path.length || a.path.localeCompare(b.path))
    .slice(0, limit)
    .map((x) => x.path)
}
