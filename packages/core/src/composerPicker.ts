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
  /** What a pick writes, when that is not `/` and the name: Codex runs a skill named `$my-skill`, and takes `/my-skill` for words. */
  token?: string
  /**
   * Sent on its own, it opens a screen of the agent's own (a picker or a
   * dialog) that the chat cannot show, so the pane switches to the terminal.
   */
  opensInTerminal?: boolean
  /** Its screen opens with words after it too, as the answer to a side question does. */
  withWords?: boolean
}

/**
 * Commands not offered that, typed in all the same, open a screen of the agent's own: what is
 * sent next would go into it, so the pane switches to the terminal.
 */
const NOT_OFFERED_SCREENS: Readonly<Record<string, readonly string[]>> = {
  claude: ['login', 'logout', 'agents', 'bashes', 'ide', 'install-github-app', 'privacy-settings', 'upgrade', 'bug', 'feedback', 'buddy'],
  codex: ['login', 'logout'],
}

/** Whether a command sent on its own opens a screen the chat cannot show. */
export function opensOwnScreen(vendor: string, name: string): boolean {
  return Boolean(NOT_OFFERED_SCREENS[vendor]?.includes(name) || builtInCommands(vendor).some((c) => c.name === name && c.opensInTerminal))
}

/** Whether sending a message opens such a screen: a command that does, alone or, for some, with words after it. */
export function messageOpensOwnScreen(vendor: string, message: string): boolean {
  const [, name, words] = /^\/(\S+)(\s[\s\S]*)?$/.exec(message.trim()) ?? []
  if (!name || !opensOwnScreen(vendor, name)) return false
  return !words || builtInCommands(vendor).some((c) => c.name === name && c.withWords)
}

/**
 * Built-in commands worth offering. The agents publish no list of their commands; Claude
 * Code's are the ones its /help lists (version 2.1), less those that would confuse the app:
 * /cd (the session's folder is the app's to change), /exit (close the tab), /login and
 * /logout (sign-in is the agent's own, in its terminal).
 */
const BUILT_IN: Readonly<Record<string, readonly CommandItem[]>> = {
  claude: [
    { name: 'clear', description: 'Start a new session with empty context', kind: 'command' },
    { name: 'compact', description: 'Free up context by summarizing the conversation so far', kind: 'command' },
    { name: 'context', description: 'Show what fills the context', kind: 'command' },
    { name: 'rename', description: 'Rename the current conversation', kind: 'command' },
    { name: 'recap', description: 'Generate a one-line session recap now', kind: 'command' },
    // Its answer is shown over the agent's own screen and kept out of the conversation; Claude
    // Code's stream mode has no such command.
    { name: 'btw', description: 'Ask a side question without interrupting Claude', kind: 'command', opensInTerminal: true, withWords: true },
    { name: 'plan', description: 'Turn on plan mode or view the plan', kind: 'command' },
    { name: 'goal', description: 'Set a goal Claude checks before stopping', kind: 'command' },
    { name: 'fast', description: 'Toggle fast mode', kind: 'command' },
    { name: 'copy', description: 'Copy the last response to clipboard', kind: 'command' },
    { name: 'init', description: 'Initialize a new CLAUDE.md file with codebase documentation', kind: 'command' },
    { name: 'code-review', description: 'Review the current diff or a PR for bugs', kind: 'command' },
    { name: 'security-review', description: 'Complete a security review of the pending changes on the current branch', kind: 'command' },
    { name: 'add-dir', description: 'Add a working directory', kind: 'command', opensInTerminal: true, withWords: true },
    { name: 'model', description: 'Switch model', kind: 'command', opensInTerminal: true },
    { name: 'effort', description: "Set the model's effort level", kind: 'command', opensInTerminal: true },
    { name: 'resume', description: 'Resume a previous session', kind: 'command', opensInTerminal: true },
    { name: 'rewind', description: 'Restore earlier code, conversation, or both', kind: 'command', opensInTerminal: true },
    { name: 'config', description: 'Open settings', kind: 'command', opensInTerminal: true },
    { name: 'permissions', description: 'Manage allow and deny tool permission rules', kind: 'command', opensInTerminal: true },
    { name: 'memory', description: 'Edit CLAUDE.md files and memory settings', kind: 'command', opensInTerminal: true },
    { name: 'mcp', description: 'Manage MCP servers', kind: 'command', opensInTerminal: true },
    { name: 'hooks', description: 'View hook configurations for tool events', kind: 'command', opensInTerminal: true },
    { name: 'plugin', description: 'Manage Claude Code plugins', kind: 'command', opensInTerminal: true },
    { name: 'skills', description: 'List available skills', kind: 'command', opensInTerminal: true },
    { name: 'tasks', description: "View and manage this session's background work", kind: 'command', opensInTerminal: true },
    { name: 'status', description: 'Show version, account, model, MCP servers, and setup warnings', kind: 'command', opensInTerminal: true },
    { name: 'usage', description: 'Show session cost, plan usage, and activity stats', kind: 'command', opensInTerminal: true },
    { name: 'doctor', description: 'Health-check your setup and fix issues', kind: 'command', opensInTerminal: true },
    { name: 'export', description: 'Export this session to a file or clipboard', kind: 'command', opensInTerminal: true },
    { name: 'theme', description: 'Change the theme', kind: 'command', opensInTerminal: true },
    { name: 'output-style', description: 'List output styles or switch to one', kind: 'command', opensInTerminal: true },
    { name: 'chrome', description: 'Open Claude in Chrome settings', kind: 'command', opensInTerminal: true },
    { name: 'release-notes', description: 'View release notes', kind: 'command', opensInTerminal: true },
    { name: 'help', description: 'Show help and available commands', kind: 'command', opensInTerminal: true },
  ],
  codex: [
    { name: 'new', description: 'Start a new conversation', kind: 'command' },
    { name: 'compact', description: 'Summarize the conversation to free up context', kind: 'command' },
    { name: 'plan', description: 'Switch between planning and implementation', kind: 'command' },
    { name: 'goal', description: 'Set a goal Codex keeps working toward', kind: 'command' },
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
 * The name of a command a message starts with and no more (`/rewind`, `/btw a question`), when it is one
 * the app knows from an agent: a built-in command of any of them, or one that opens a screen of its own. Null
 * for a message that is not a command, or whose first word is a name the app does not know (a path such as
 * `/etc/hosts`, a skill, a command of someone's own), so what is not known is sent as it always was.
 */
export function knownCommandIn(message: string): string | null {
  const name = /^\/([^\s/]+)(?:\s[\s\S]*)?$/.exec(message.trim())?.[1]
  if (!name) return null
  const known = Object.values(NOT_OFFERED_SCREENS).some((names) => names.includes(name)) || Object.values(BUILT_IN).some((list) => list.some((c) => c.name === name))
  return known ? name : null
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

import type { AppState, Session } from './index.ts'
import { findSession, sessionReadRefusal } from './sessionSend.ts'
import type { VendorId } from './vendors.ts'

export type PickerTrigger = { kind: 'command' | 'skill' | 'file' | 'reference'; query: string; start: number }

// A character of Chinese, Japanese or Korean text, or of its punctuation and brackets. Words are not
// set apart by spaces there, so one of these ends a word as a space does. The wide forms of Latin
// letters and digits are left out: they are part of a word.
const UNSPACED = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\u30fb\u30fc\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]`
// The last @ after such text; else the first of the word, whose name may hold another (`@types`).
const LAST_AT = new RegExp(String.raw`${UNSPACED}@([^\s@]*)$`, 'u')
const FIRST_AT = new RegExp(String.raw`(?:^|\s|${UNSPACED})@(\S*)$`, 'u')
const REFERENCE = new RegExp(String.raw`(?:^|\s|${UNSPACED})#([^\s#]*)$`, 'u')

/**
 * The picker the text before the caret asks for: `/` at the very start (a
 * command or a skill) or after a space (a skill), `@` at the start, after a
 * space or right after Chinese, Japanese or Korean text (a file), and # in the same places (a pull request or an issue).
 * A `#` that begins a line asks only once something follows it, so a Markdown heading (`# Title`,
 * `## Title`) never opens it. With `dollar`, `$` at the start or after a space asks for a skill too, as in
 * Codex. `start` is where the `/`, `$`, `@` or `#` is.
 */
export function pickerTrigger(before: string, dollar = false): PickerTrigger | null {
  const lead = /^\/([^\s/]*)$/.exec(before)
  if (lead) return { kind: 'command', query: lead[1] ?? '', start: 0 }
  const mid = /\s\/([^\s/]*)$/.exec(before)
  if (mid) return { kind: 'command', query: mid[1] ?? '', start: before.length - (mid[1] ?? '').length - 1 }
  const skill = dollar ? /(?:^|\s)\$([^\s$/]*)$/.exec(before) : null
  if (skill) return { kind: 'skill', query: skill[1] ?? '', start: before.length - (skill[1] ?? '').length - 1 }
  const at = LAST_AT.exec(before) ?? FIRST_AT.exec(before)
  if (at) return { kind: 'file', query: at[1] ?? '', start: before.length - (at[1] ?? '').length - 1 }
  const ref = REFERENCE.exec(before)
  if (ref) {
    const query = ref[1] ?? ''
    const start = before.length - query.length - 1
    // At the start of a line a lone # is the start of a heading.
    const startsLine = start === 0 || before[start - 1] === '\n'
    if (query || !startsLine) return { kind: 'reference', query, start }
  }
  return null
}

/** A pull request or an issue of the repository, as the `#` picker lists it. */
export interface GithubReference {
  kind: 'pull' | 'issue'
  number: number
  title: string
  state: 'open' | 'closed' | 'merged'
  url: string
}

/** How many the picker lists at most. */
export const REFERENCES_SHOWN = 30

/**
 * The references that answer what was typed after the `#`: a number (that one first, then the ones
 * that begin with it) or words of the title. With nothing typed, the first ones as given (the
 * latest first).
 */
export function rankReferences(list: readonly GithubReference[], query: string): GithubReference[] {
  const q = query.trim().toLowerCase()
  if (!q) return list.slice(0, REFERENCES_SHOWN)
  const numeric = /^\d+$/.test(q)
  const scored: { item: GithubReference; score: number; order: number }[] = []
  list.forEach((item, order) => {
    const number = String(item.number)
    const score = numeric && number === q ? 0 : numeric && number.startsWith(q) ? 1 : item.title.toLowerCase().includes(q) ? 2 : -1
    if (score >= 0) scored.push({ item, score, order })
  })
  // The ones that begin with a number go from the nearest (12, 120, 1203); the rest as given.
  return scored.sort((a, b) => a.score - b.score || (a.score === 1 ? a.item.number - b.item.number : a.order - b.order)).slice(0, REFERENCES_SHOWN).map((x) => x.item)
}

/**
 * What a pick puts in the message: the address and the title, on one line. The text of the title is
 * someone else's, so it is cut short; the body is never put in: the agent reads the page itself.
 */
export function referenceToken(item: GithubReference): string {
  const title = item.title.replace(/\s+/g, ' ').trim().slice(0, 80)
  return title ? `${item.url} (${title})` : item.url
}

/** In small letters, each in its own place: a letter that would become two (U+0130) is left as it is. */
function smallLetters(text: string): string {
  const small = text.toLowerCase()
  if (small.length === text.length) return small
  return text.split('').map((c) => (c.toLowerCase().length === 1 ? c.toLowerCase() : c)).join('')
}

/**
 * How much of the text after the caret is the rest of a file's name whose beginning is `typed`: the
 * longest of the paths, or of their ends (`main.ts` of `src/main.ts`), that is written there.
 * Nothing after a lone `@`: a name there may as well be the sentence's.
 */
function restOfName(typed: string, after: string, paths: readonly string[]): number {
  if (!typed) return 0
  const written = smallLetters(typed + after).replace(/\\/g, '/')
  let longest = typed.length
  for (const path of paths) {
    const name = smallLetters(path.endsWith('/') ? path.slice(0, -1) : path)
    for (let at = 0; name.length - at > longest;) {
      if (name[at] === written[0] && written.startsWith(name.slice(at))) longest = name.length - at
      const slash = name.indexOf('/', at)
      if (slash < 0) break
      at = slash + 1
    }
  }
  return longest - typed.length
}

/**
 * The text after a pick: the trigger and what was typed after it (to the
 * next space) become the token and one space; the caret goes after them. For
 * a file, what follows the caret goes only as far as it is the rest of the name of one of `paths` (a
 * mention picked again): anything else is the sentence's and stays. A reference keeps the text
 * after the caret too. A space goes before the token
 * too, so a mention inside text without spaces stands apart as one typed after a space.
 */
export function applyPick(text: string, caret: number, trigger: PickerTrigger, token: string, paths: readonly string[] = []): { text: string; caret: number } {
  const file = trigger.kind === 'file'
  const after = text.slice(caret)
  // A reference can be inserted in the middle of a sentence without spaces.
  const reference = trigger.kind === 'reference'
  let end = caret + (file ? restOfName(trigger.query, after, paths) : reference ? 0 : /^\S*/.exec(after)![0].length)
  if (text[end] === ' ') end += 1
  const before = text.slice(0, trigger.start)
  const head = `${before}${(file || reference) && /\S$/.test(before) ? ' ' : ''}${token} `
  return { text: head + text.slice(end), caret: head.length }
}

/** How well a command matches what was typed, the lower the better; undefined when it does not. */
function commandScore(item: CommandItem, query: string): number | undefined {
  const q = query.toLowerCase()
  const name = item.name.toLowerCase()
  if (!q) return 1
  // The very name typed comes first, ahead of longer names that start with it.
  if (name === q) return -0.5
  if (name.startsWith(q)) return 0
  if (name.includes(q)) return 1
  return (item.description ?? '').toLowerCase().includes(q) ? 2 : undefined
}

/** Commands and skills matching what was typed: names that start with it first, then names that contain it. */
export function rankCommands(items: readonly CommandItem[], query: string, limit = 50): CommandItem[] {
  return items
    .flatMap((item) => {
      const s = commandScore(item, query)
      return s === undefined ? [] : [{ item, s }]
    })
    .sort((a, b) => a.s - b.s || a.item.name.localeCompare(b.item.name))
    .slice(0, limit)
    .map((x) => x.item)
}

/**
 * The `/` picker's list: the matching commands, then the matching skills, each best match
 * first, and the one to highlight: the best match of all, a command before a skill that
 * matches as well.
 */
export function groupCommands(items: readonly CommandItem[], query: string): { items: CommandItem[]; preferred: number } {
  const commands = rankCommands(items.filter((c) => c.kind === 'command'), query)
  const skills = rankCommands(items.filter((c) => c.kind === 'skill'), query)
  const best = (list: CommandItem[]) => (list[0] ? (commandScore(list[0], query) as number) : Infinity)
  return { items: [...commands, ...skills], preferred: best(skills) < best(commands) ? commands.length : 0 }
}

/**
 * Whether Enter picks a command from the `/` picker, completing what was typed. Only one whose
 * name starts with it, and is longer: `/re` picks `/recap`. A name typed in full is sent as
 * it is, as the agent runs it; and `/review` never turns into `/code-review` (found because
 * its name holds the word), but is sent as typed. Tab still picks.
 */
export function enterPicksCommand(name: string, typed: string): boolean {
  const n = name.toLowerCase()
  const t = typed.toLowerCase()
  return n.startsWith(t) && n !== t
}

/** Adds the folders represented by the file list, marked with a trailing slash. */
export function withFolderMentions(files: readonly string[]): string[] {
  const folders = new Set<string>()
  for (const file of files) {
    for (let slash = file.lastIndexOf('/'); slash > 0; slash = file.lastIndexOf('/', slash - 1)) {
      const folder = file.slice(0, slash + 1)
      if (folders.has(folder)) break
      folders.add(folder)
    }
  }
  return [...files, ...folders]
}

/**
 * Files matching what was typed, as paths relative to the folder: the file's
 * own name starting with it first, then its name containing it, then any
 * part of its path; shorter paths first within each.
 */
export function rankFiles(paths: readonly string[], query: string, limit = 50): string[] {
  const q = query.toLowerCase().replace(/\\/g, '/')
  if (limit <= 0) return []
  const score = (path: string) => {
    if (!q) return 0
    const p = path.toLowerCase()
    if (!p.includes(q)) return -1
    const end = p.endsWith('/') ? p.length - 1 : p.length
    const from = p.lastIndexOf('/', end - 1) + 1
    if (p.startsWith(q, from) && from + q.length <= end) return 0
    const at = p.indexOf(q, from)
    return at >= 0 && at + q.length <= end ? 1 : 2
  }
  // Keep only the best `limit` so far (sorted), instead of sorting every path.
  const keptPaths: string[] = []
  const keptScores: number[] = []
  const before = (s: number, path: string, i: number) =>
    s - keptScores[i]! || path.length - keptPaths[i]!.length || path.localeCompare(keptPaths[i]!)
  for (const path of paths) {
    const s = score(path)
    if (s < 0) continue
    if (keptPaths.length >= limit && before(s, path, keptPaths.length - 1) >= 0) continue
    let at = keptPaths.length
    while (at > 0 && before(s, path, at - 1) < 0) at--
    keptPaths.splice(at, 0, path)
    keptScores.splice(at, 0, s)
    if (keptPaths.length > limit) {
      keptPaths.pop()
      keptScores.pop()
    }
  }
  return keptPaths
}

/** A session the `@` picker offers, and the words a pick puts in the message. */
export interface SessionMention {
  id: string
  title: string
  vendor: VendorId
  token: string
}

/** How many sessions the `@` picker shows above the files: few before anything is typed. */
const SESSIONS_UNTYPED = 5
const SESSIONS_TYPED = 8

/**
 * The other sessions whose conversation `oyakata session read` can read, matching what was typed:
 * names that start with it first. The words picked name the session and how to read it, so any
 * agent reads it on demand and nothing of it is pasted. A name the command would not take as it is
 * (another session has it, or a shell would change it) gives way to the ID.
 */
export function sessionMentions(sessions: readonly Session[], selfId: string, query: string): SessionMention[] {
  const q = query.toLowerCase()
  const state = { sessions } as AppState
  return sessions
    .filter((s) => s.id !== selfId && !s.draft && !s.archived && !sessionReadRefusal(s) && s.title.toLowerCase().includes(q))
    .sort((a, b) => Number(b.title.toLowerCase().startsWith(q)) - Number(a.title.toLowerCase().startsWith(q)))
    .slice(0, q ? SESSIONS_TYPED : SESSIONS_UNTYPED)
    .map((s) => {
      const found = findSession(state, s.title)
      const name = 'session' in found && found.session.id === s.id && !/["\\$`!\r\n]/.test(s.title) ? s.title : s.id
      return { id: s.id, title: s.title, vendor: s.vendor, token: `session ${JSON.stringify(s.title)} (oyakata session read "${name}")` }
    })
}
