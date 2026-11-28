// Tool calls in the chat, gathered into runs: the calls an agent makes
// between two replies show as one row that opens to list them, rather than
// a row each. The row says what the run did, by kind of call.

import type { ChatItem, ChatTool } from './chat.ts'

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
export function groupToolRuns(items: readonly ChatItem[]): ChatBlock[] {
  const out: ChatBlock[] = []
  let run: ChatTool[] = []
  const flush = () => {
    if (run.length === 1) out.push(run[0]!)
    else if (run.length > 1) out.push({ kind: 'tool-run', id: run[0]!.id, tools: run })
    run = []
  }
  for (const item of items) {
    if (item.kind === 'tool') run.push(item)
    else {
      flush()
      out.push(item)
    }
  }
  flush()
  return out
}

export type ToolKind = 'read' | 'search' | 'edit' | 'run' | 'fetch' | 'agent' | 'other'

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
}

export function toolKind(name: string): ToolKind {
  return KINDS[name] ?? 'other'
}

/** What a run did, by kind of call, in a fixed order, and how many calls failed. */
export function summarizeToolRun(tools: readonly ChatTool[]): { kinds: { kind: ToolKind; count: number }[]; failed: number; running: ChatTool | null } {
  const order: ToolKind[] = ['read', 'search', 'edit', 'run', 'fetch', 'agent', 'other']
  const counts = new Map<ToolKind, number>()
  for (const t of tools) counts.set(toolKind(t.name), (counts.get(toolKind(t.name)) ?? 0) + 1)
  return {
    kinds: order.filter((k) => counts.has(k)).map((kind) => ({ kind, count: counts.get(kind)! })),
    failed: tools.filter((t) => t.isError).length,
    // The newest call still going, which the row names while the agent works.
    running: [...tools].reverse().find((t) => t.result === undefined) ?? null,
  }
}
