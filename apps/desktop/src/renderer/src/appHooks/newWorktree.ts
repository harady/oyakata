// The worktree a new session starts in, and those of the same name made with it in the repositories
// of its project's other folders (see projectFolders.ts in the core).

import { chatTakesFolders, isHere, otherProjectFolders, terminalTakesFolders, worktreeOptions, type AppSettings, type SessionView, type SessionWorktree, type VendorId } from '@oyakata/core'
import type { CreateWorktreeResult } from '../../../shared/api'

type Chosen = Omit<NonNullable<Parameters<typeof window.oyakata.createWorktree>[1]>, 'folder' | 'branchPrefix' | 'others' | 'ownOnly'>

/**
 * Makes the worktree for a session of `vendor` started in `folder`. On a new branch, the project's
 * other repositories get one too, if the agent can be given them; on a branch there already or a pull
 * request's, which are one repository's, they are worked on where they are. On another machine an
 * agent is given no other folders, so there it is the session's own only. Those folders are told in any
 * case: one that leads into the session's own repository by a link is found in the worktree by it.
 */
export function makeWorktree(settings: AppSettings | undefined, folder: string, start: { vendor: VendorId; view?: SessionView }, chosen: Chosen = {}): Promise<CreateWorktreeResult> {
  const takes = start.view === 'chat' ? chatTakesFolders(start.vendor) : terminalTakesFolders(start.vendor)
  const others = isHere(folder) ? otherProjectFolders(settings, { cwd: folder }) : []
  const ownOnly = !takes || chosen.branch !== undefined || chosen.pullRequest !== undefined
  return window.oyakata.createWorktree(folder, { ...worktreeOptions(settings), ...chosen, ...(others.length ? { others, ...(ownOnly ? { ownOnly } : {}) } : {}) })
}

/** Why none was made, for a start with nobody at the window to ask: the repository to trust is named. `say` puts it in the person's language. */
export const whyNotMade = (made: Extract<CreateWorktreeResult, { ok: false }>, say = (words: string) => words): string => (made.trust ? `${made.trust}: ${say(made.error)}` : say(made.error))

/** A worktree just made, as its session keeps it. */
export function worktreeMade(made: Extract<CreateWorktreeResult, { ok: true }>): SessionWorktree {
  return { root: made.root, path: made.path, branch: made.branch, ...(made.name ? { name: made.name } : {}), ...(made.keepsBranch ? { keepsBranch: true as const } : {}), ...(made.others?.length ? { others: made.others } : {}), ...(made.openedAt ? { openedAt: made.openedAt } : {}), ...(made.links ? { links: made.links } : {}) }
}
