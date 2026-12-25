// Tool calls in the chat, gathered into runs: the calls an agent makes
// between two replies show as one row that opens to list them, rather than
// a row each. The row says what the run did, by kind of call.

import type { ChatItem, ChatTool } from './chat.ts'
import { changedFiles, type ChangedFile } from './fileChanges.ts'
import type { OtherChanges } from './otherChanges.ts'

/** Several tool calls in a row, shown as one row. */
export interface ChatToolRun {
  kind: 'tool-run'
  /** The first call's ID, so the row keeps its place (and whether it is open) as calls are added. */
  id: string
  tools: ChatTool[]
}
export type ChatBlock = ChatItem | ChatToolRun

/**
 * The conversation as shown: two or more tool calls in a row become one run;
 * a lone call stays a call of its own.
 */
export function groupToolRuns(items: readonly ChatItem[], hideThinking = false): ChatBlock[] {
  const out: ChatBlock[] = []
  let run: ChatTool[] = []
  const flush = () => {
    if (run.length === 1) out.push(run[0]!)
    else if (run.length > 1) out.push({ kind: 'tool-run', id: run[0]!.id, tools: run })
    run = []
  }
  for (const item of items) {
    if (hideThinking && item.kind === 'thinking') continue
    // A figure the agent shows is a row of its own, not folded into a run.
    if (item.kind === 'tool' && !item.html) run.push(item)
    else {
      flush()
      out.push(item)
    }
  }
  flush()
  return out
}

/** The work of a finished turn before its answer, shown as one row that opens to show it. */
export interface ChatTurnSteps {
  kind: 'turn-steps'
  /** The first step's ID, so the row keeps its place. */
  id: string
  blocks: ChatBlock[]
}

export type TranscriptView = 'normal' | 'thinking' | 'verbose'

function presentTurns(items: readonly ChatItem[], active: boolean, keepOpen: boolean, view?: TranscriptView): ChatShown[] {
  const blocks = view === 'verbose' ? items : groupToolRuns(items, view === 'normal')
  return foldFinishedTurns(blocks, active, keepOpen, view)
}
/**
 * The conversation as shown (see foldFinishedTurns), worked out again only for its last turn
 * when the turns before it are as they were: a long conversation grows at its end, and folding
 * all of it on every line added would cost a pass over thousands of items each time. `cache`
 * holds the turns before the last, as last worked out; pass the same object each time.
 */
export function shownConversation(items: readonly ChatItem[], lastTurnActive: boolean, cache: ShownCache, keepLastOpen = false, view?: TranscriptView): ChatShown[] {
  let last = items.length
  while (last > 0 && !startsTurnItem(items[last - 1]!)) last--
  // The last turn starts at `last - 1` (its user message), or there is only one turn.
  const split = Math.max(0, last - 1)
  // The turns worked out last time, as they were: those finished since are worked out and added.
  const earlier = cache.items
  let kept = cache.view === view && earlier.length <= split
  for (let i = 0; kept && i < earlier.length; i++) kept = earlier[i] === items[i]
  if (!kept) {
    cache.view = view
    cache.items = items.slice(0, split)
    cache.shown = presentTurns(cache.items, false, false, view)
  } else if (earlier.length < split) {
    const added = items.slice(earlier.length, split)
    for (const item of added) earlier.push(item)
    for (const block of presentTurns(added, false, false, view)) cache.shown.push(block)
  }
  return cache.shown.concat(presentTurns(items.slice(split), lastTurnActive, keepLastOpen, view))
}
export interface ShownCache {
  items: ChatItem[]
  shown: ChatShown[]
  view?: TranscriptView
}

function startsTurnItem(item: ChatItem): boolean {
  return item.kind === 'user' || (item.kind === 'notice' && item.startsTurn === true)
}

/** The files a finished turn changed, shown after its answer. */
export interface ChatTurnChanges {
  kind: 'turn-changes'
  id: string
  files: ChangedFile[]
  /** The calls the changes come from, whose lines are read again when they were kept short (see shedToolDetail). */
  toolIds: string[]
  /** Some of the calls were kept short: their lines are not here. */
  cut?: true
}
export type ChatShown = ChatBlock | ChatTurnSteps | ChatTurnChanges

/**
 * The conversation as shown, with each finished turn folded to its answer:
 * between the user's message and the agent's last reply, the agent's notes
 * and tool calls fold into rows that open to show them. Only what is folded
 * away in the usual agent apps folds: some steps stay in view (see
 * `staysInView`), and the work on either side of one folds on its own. The
 * turn still going (`lastTurnActive`) is left open, as is a turn that has no
 * reply at its end or no tool call before it. `keepLastOpen` leaves the last
 * turn open once it has ended too (the files it changed still listed after its
 * answer): it may be being read, and folding it then would take away what the
 * reader is on.
 */
export function foldFinishedTurns(blocks: readonly ChatBlock[], lastTurnActive: boolean, keepLastOpen = false, view?: TranscriptView): ChatShown[] {
  const out: ChatShown[] = []
  // Turns start at each user message, or at a notification the agent answers (a background
  // task's report, a scheduled run); anything before the first one is a turn of its own.
  const startsTurn = (b: ChatBlock | undefined) => b?.kind === 'user' || (b?.kind === 'notice' && b.startsTurn === true)
  const turns: ChatBlock[][] = []
  for (const block of blocks) {
    if (startsTurn(block) || !turns.length) turns.push([block])
    else turns[turns.length - 1]!.push(block)
  }
  turns.forEach((turn, i) => {
    const isLast = i === turns.length - 1
    const active = lastTurnActive && isLast
    const head = startsTurn(turn[0]) ? 1 : 0
    const last = turn[turn.length - 1]
    const work = turn.slice(head, -1)
    if (view === 'verbose' || active || (keepLastOpen && isLast) || last?.kind !== 'text' || last.update || !work.length || !work.some((b) => b.kind === 'tool' || b.kind === 'tool-run')) out.push(...turn)
    else out.push(...turn.slice(0, head), ...foldWork(work, last, view === 'thinking'), last)
    // A finished turn that changed files says which, after its answer. Failed edits changed nothing.
    const editing = active ? [] : toolsIn(turn).filter((t) => t.edits && t.result !== undefined && !t.isError)
    const edits = editing.flatMap((t) => t.edits ?? [])
    if (edits.length)
      out.push({ kind: 'turn-changes', id: `changes:${turn[0]!.id}`, files: changedFiles(edits), toolIds: editing.map((t) => t.id), ...(editing.some((t) => t.cut) ? { cut: true as const } : {}) })
  })
  return out
}

/** Tools whose rows stay in view: a question put to the user, a plan, and a subagent's work (which may outlive the turn). */
const TOOLS_IN_VIEW = new Set(['AskUserQuestion', 'ExitPlanMode', 'Agent', 'Task'])

/**
 * Whether a step of a finished turn's work stays in view, given the step after it (the answer,
 * after the last): notes followed by more words rather than work, the words that lead into a
 * question, a plan or an interruption, and those rows themselves; what is not the agent's notes
 * or tool calls (a notice, a command's output).
 */
function staysInView(step: ChatItem, next: ChatItem): boolean {
  if (step.kind === 'tool') return TOOLS_IN_VIEW.has(step.name) || !!step.html
  // What it thought on the way folds with the work it led to.
  if (step.kind === 'thinking') return false
  if (step.kind !== 'text') return true
  // How the work goes, told on the way, folds with that work.
  if ((next.kind === 'text' && !step.update) || next.kind === 'notice') return true
  return next.kind === 'tool' && (next.name === 'AskUserQuestion' || next.name === 'ExitPlanMode')
}

/** A finished turn's work, the steps that stay in view among rows for the rest. */
function foldWork(work: readonly ChatBlock[], answer: ChatItem, showThinking: boolean): ChatShown[] {
  const steps: ChatItem[] = work.flatMap((b) => (b.kind === 'tool-run' ? b.tools : [b]))
  const out: ChatShown[] = []
  let folded: ChatItem[] = []
  const flush = () => {
    if (folded.length) out.push({ kind: 'turn-steps', id: folded[0]!.id, blocks: groupToolRuns(folded) })
    folded = []
  }
  // What follows a step, past what was told of the work between them.
  const afterUpdates = (i: number): ChatItem => {
    let step = steps[i]
    while (step?.kind === 'text' && step.update) step = steps[++i]
    return step ?? answer
  }
  steps.forEach((step, i) => {
    if ((showThinking && step.kind === 'thinking') || staysInView(step, afterUpdates(i + 1))) {
      flush()
      out.push(step)
    } else folded.push(step)
  })
  flush()
  return out
}

/** Every tool call in some blocks, runs opened up. */
export function toolsIn(blocks: readonly ChatBlock[]): ChatTool[] {
  return blocks.flatMap((b) => (b.kind === 'tool' ? [b] : b.kind === 'tool-run' ? b.tools : []))
}

/**
 * The files the agent's edits changed from the user's message `messageId` on: what putting the
 * files back to before it changes. Only its own edits are kept to be put back (not what a command
 * or a subagent changed), and only those that went through.
 */
export function filesChangedSince(items: readonly ChatItem[], messageId: string): ChangedFile[] {
  const at = items.findIndex((i) => i.kind === 'user' && i.id === messageId)
  if (at < 0) return []
  const edits = items.slice(at).flatMap((i) => (i.kind === 'tool' && i.edits && i.result !== undefined && !i.isError ? i.edits : []))
  return changedFiles(edits)
}

/** A file putting the code back changes; the lines are those of the agent's own edits, when it made any since. `others`: what else changed in it since, which goes too. */
export type FileToRestore = { path: string; added?: number; removed?: number; others?: OtherChanges }

/**
 * The files putting the code back to before the user's message `messageId` changes: as Claude Code
 * said (`told`), or, when it did not, every file its edits touched. One it only edited earlier goes back
 * too, when it was changed since by someone else. None when the agent edited nothing since: then all
 * there is to lose is other people's work.
 */
export function filesToRestore(items: readonly ChatItem[], messageId: string, told?: readonly string[] | null): FileToRestore[] {
  const since = filesChangedSince(items, messageId).map(({ path, added, removed }) => ({ path, added, removed }))
  if (!since.length) return []
  // Windows names one file in more than one way.
  const key = (path: string) => (/^[a-z]:/i.test(path) ? path.replaceAll('\\', '/').toLowerCase() : path)
  const known = new Map(since.map((file) => [key(file.path), file]))
  if (told) return told.map((path) => ({ ...known.get(key(path)), path }))
  const first = items.find((i) => i.kind === 'user')!
  return [...since, ...filesChangedSince(items, first.id).filter((file) => !known.has(key(file.path))).map(({ path }) => ({ path }))]
}

export type ToolKind = 'read' | 'search' | 'edit' | 'run' | 'fetch' | 'agent' | 'image' | 'other'

const KINDS: Readonly<Record<string, ToolKind>> = {
  Read: 'read',
  NotebookRead: 'read',
  Grep: 'search',
  Glob: 'search',
  LS: 'search',
  WebSearch: 'search',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Bash: 'run',
  PowerShell: 'run',
  shell: 'run',
  Shell: 'run',
  Script: 'run',
  exec_command: 'run',
  apply_patch: 'edit',
  WebFetch: 'fetch',
  Agent: 'agent',
  Task: 'agent',
  'Image generation': 'image',
}

export function toolKind(name: string): ToolKind {
  return KINDS[name] ?? 'other'
}

/** What a run did, by kind of call, in a fixed order, and how many calls failed or were stopped by auto mode. */
export function summarizeToolRun(tools: readonly ChatTool[]): { kinds: { kind: ToolKind; count: number }[]; failed: number; blocked: number; running: ChatTool | null } {
  const order: ToolKind[] = ['read', 'search', 'edit', 'run', 'fetch', 'agent', 'image', 'other']
  const counts = new Map<ToolKind, number>()
  for (const t of tools) counts.set(toolKind(t.name), (counts.get(toolKind(t.name)) ?? 0) + 1)
  return {
    kinds: order.filter((k) => counts.has(k)).map((kind) => ({ kind, count: counts.get(kind)! })),
    failed: tools.filter((t) => t.isError && !t.autoMode).length,
    blocked: tools.filter((t) => t.autoMode).length,
    // The newest call still going, which the row names while the agent works.
    running: [...tools].reverse().find((t) => t.result === undefined) ?? null,
  }
}
