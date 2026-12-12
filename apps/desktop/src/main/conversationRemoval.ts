// Removing a past conversation from the History tab. Claude Code keeps no command for it, so its
// record (and the folder it keeps beside it) goes to the Trash, where it can be put back. Codex
// has `codex delete`, which also clears the lists it keeps of its conversations, so that is asked.
import { existsSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { HistoryVendor } from '@oyakata/core'

export interface RemovalDeps {
  /** Moves a file or folder to the Trash. */
  trash(path: string): Promise<void>
  /** Runs `codex delete` for the conversation, in the Codex folder that holds it. */
  codexDelete(id: string, home: string): Promise<void>
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi

/** The ID of a Codex conversation, from its file name (`rollout-<time>-<id>.jsonl`); never one a window sent. */
export function codexIdOfFile(file: string): string | null {
  const found = basename(file, '.jsonl').match(UUID)
  return found ? found[found.length - 1].toLowerCase() : null
}

/** The Codex folder that holds a conversation's file: the one above its `sessions` folder. */
export function codexHomeOfFile(file: string): string | null {
  let folder = dirname(file)
  for (let up = 0; up < 6; up++) {
    if (basename(folder) === 'sessions') return dirname(folder)
    const parent = dirname(folder)
    if (parent === folder) return null
    folder = parent
  }
  return null
}

/** Whether the conversation was removed (its file is gone). */
export async function removeConversation(target: { file: string; vendor: HistoryVendor }, deps: RemovalDeps): Promise<boolean> {
  const { file } = target
  if (target.vendor === 'codex') {
    const id = codexIdOfFile(file)
    const home = codexHomeOfFile(file)
    if (!id || !home) return false
    if (existsSync(file)) await deps.codexDelete(id, home)
    return !existsSync(file)
  }
  if (target.vendor !== 'claude') return false
  // What Claude Code keeps beside the conversation (its subagents' records, long tool output) goes
  // first, so a failure leaves the conversation itself listed to try again.
  const beside = join(dirname(file), basename(file, '.jsonl'))
  if (existsSync(beside) && statSync(beside).isDirectory()) await deps.trash(beside)
  if (existsSync(file)) await deps.trash(file)
  return !existsSync(file)
}
