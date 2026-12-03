import { isAbsolute, resolve } from 'node:path'
import { isNetworkPath, type CliReply, type CliWorktreeRequest } from '@oyakata/core'
import type { WorktreeList } from '../shared/api'
import { isInRealDirectory } from './realDirectory'
import { git, listWorktrees, sameFolder } from './worktrees'

type Checkout = WorktreeList['worktrees'][number]

const display = (checkout: Checkout) => `${checkout.branch || '(detached)'}\t${checkout.path.replace(/[\r\n\t]/g, (mark) => JSON.stringify(mark).slice(1, -1))}`

/** Resolve the shell location only within a registered, local checkout of the session's repository. */
async function currentCheckout(from: string, checkouts: Checkout[]): Promise<Checkout | undefined> {
  if (isNetworkPath(from)) return
  for (const checkout of checkouts) {
    if (isNetworkPath(checkout.path) || !(await isInRealDirectory(from, checkout.path))) continue
    // A folder inside one checkout can be the root of a different repository.
    const top = await git(from, ['rev-parse', '--show-toplevel'], 5_000, undefined, { optional: true })
    if (top.ok) return checkouts.find((entry) => sameFolder(entry.path, top.out.replace(/\r?\n$/, '')))
    return
  }
}

export async function inspectWorktrees(home: string, from: string, request: CliWorktreeRequest): Promise<CliReply> {
  if (isNetworkPath(home)) return { ok: false, message: 'oyakata: the session folder cannot be on the network' }
  const listed = await listWorktrees(home, { includeMain: true, localOnly: true })
  if (!listed?.worktrees.length) return { ok: false, message: "oyakata: could not list checkouts of this session's Git repository" }
  const { root, worktrees } = listed
  if (request.action === 'list') {
    return { ok: true, message: request.json ? JSON.stringify(listed, null, 2) : worktrees.map(display).join('\n') }
  }
  const selector = request.action === 'show' ? request.selector : 'current'
  const checkout = selector === 'current' || selector === 'active'
    ? await currentCheckout(from, worktrees)
    : selector.startsWith('branch:')
      ? worktrees.find((entry) => entry.branch === selector.slice('branch:'.length))
      : worktrees.find((entry) => {
          const path = selector.slice('path:'.length)
          return (isAbsolute(path) || !isNetworkPath(from)) && sameFolder(entry.path, resolve(from, path))
        })
  if (!checkout) return { ok: false, message: "oyakata: no matching checkout in this session's Git repository" }
  return { ok: true, message: request.json ? JSON.stringify({ root, ...checkout }, null, 2) : display(checkout) }
}
