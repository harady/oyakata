// The worktrees of a repository on another machine, asked for there (see farCalls/worktrees.ts) and
// answered as those of this computer are: a path from there gets its machine back at its head (see
// place.ts in @oyakata/core). To read only. While that machine is not connected these throw, which
// says something else than null: no repository, or no worktree.

import { parsePlace, placeText, type SessionWorktree } from '@oyakata/core'
import type { StartingPoints, WorktreeList } from '../shared/api'
import type { worktreeCalls } from './farCalls/worktrees'
import { askMachine } from './farFolder'

async function ask<T>(folder: string, call: keyof typeof worktreeCalls, ...more: unknown[]): Promise<{ found: T; at: (path: string) => string } | null> {
  const answer = await askMachine<T | null>(folder, call, (path) => [path, ...more])
  if (answer.ok) return answer.value === null ? null : { found: answer.value, at: (path) => placeText(parsePlace(folder)!.machine, path) }
  if (answer.why === 'apart') throw new Error('That machine is not connected.')
  // Without the folder: a path names what the person works on.
  console.warn(`${call} failed on another machine: ${answer.message}`)
  return null
}

export async function listFarWorktrees(folder: string): Promise<WorktreeList | null> {
  const answer = await ask<WorktreeList>(folder, 'worktrees:list')
  return answer && { root: answer.at(answer.found.root), worktrees: answer.found.worktrees.map((tree) => ({ ...tree, path: answer.at(tree.path) })) }
}

export async function farWorktreeOf(folder: string): Promise<SessionWorktree | null> {
  const answer = await ask<SessionWorktree>(folder, 'worktrees:of')
  return answer && { ...answer.found, root: answer.at(answer.found.root), path: answer.at(answer.found.path) }
}

/** `preferredBase` is given the repository's main folder as a place. */
export async function farStartingPoints(folder: string, preferredBase: (root: string) => string | undefined): Promise<StartingPoints | null> {
  const root = await ask<string>(folder, 'worktrees:root')
  const answer = root && await ask<StartingPoints>(folder, 'worktrees:from', preferredBase(root.at(root.found)))
  return answer && { ...answer.found, root: answer.at(answer.found.root) }
}
