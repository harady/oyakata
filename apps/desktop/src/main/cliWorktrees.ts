import { isAbsolute, normalize, resolve } from 'node:path'
import { isNetworkPath, type CliReply, type CliWorktreeRequest } from '@oyakata/core'
import type { WorktreeList } from '../shared/api'
import { onItsDrive, realPlace } from './drivePath'
import { isInRealDirectory } from './realDirectory'
import { git, listRepositoryCheckouts, sameFolder } from './worktrees'

type Checkout = WorktreeList['worktrees'][number]

const display = (checkout: Checkout) => `${checkout.branch || '(detached)'}\t${checkout.path.replace(/[\r\n\t]/g, (mark) => JSON.stringify(mark).slice(1, -1))}`

export async function checkoutByPath(checkouts: Checkout[], path: string): Promise<Checkout | undefined> {
  if (isNetworkPath(path)) return
  const exact = checkouts.find((entry) => sameFolder(entry.path, path))
  if (exact) return exact
  const physical = await realPlace(path).catch(() => null)
  if (!physical || isNetworkPath(physical)) return
  for (const entry of checkouts) {
    if (isNetworkPath(entry.path)) continue
    if (sameFolder(entry.path, physical)) return entry
    const registeredPath = await realPlace(entry.path).catch(() => null)
    if (registeredPath && sameFolder(registeredPath, physical)) return entry
  }
}

/** Resolve the shell location only within a registered, local checkout of the session's repository. */
export async function currentCheckout(from: string, checkouts: Checkout[]): Promise<Checkout | undefined> {
  if (isNetworkPath(from)) return
  for (const checkout of checkouts) {
    if (isNetworkPath(checkout.path) || !(await isInRealDirectory(from, checkout.path))) continue
    // A folder inside one checkout can be the root of a different repository.
    const top = await git(from, ['rev-parse', '--show-toplevel'], 5_000, undefined, { optional: true })
    if (top.ok) return checkoutByPath(checkouts, await onItsDrive(from, normalize(top.out.replace(/\r?\n$/, ''))))
    return
  }
}

export async function selectCheckout(from: string, checkouts: Checkout[], selector: string): Promise<Checkout | undefined> {
  if (selector === 'current' || selector === 'active') return currentCheckout(from, checkouts)
  if (selector.startsWith('branch:')) return checkouts.find((entry) => entry.branch === selector.slice('branch:'.length))
  const path = selector.slice('path:'.length)
  if (isNetworkPath(path) || (!isAbsolute(path) && isNetworkPath(from))) return
  const requested = resolve(from, path)
  return checkoutByPath(checkouts, requested)
}

export async function inspectWorktrees(home: string, from: string, request: CliWorktreeRequest): Promise<CliReply> {
  if (isNetworkPath(home)) return { ok: false, message: 'oyakata: the session folder cannot be on the network' }
  const listed = await listRepositoryCheckouts(home)
  if (!listed?.worktrees.length) return { ok: false, message: "oyakata: could not list checkouts of this session's Git repository" }
  const { root, worktrees } = listed
  if (request.action === 'list') {
    return { ok: true, message: request.json ? JSON.stringify(listed, null, 2) : worktrees.map(display).join('\n') }
  }
  const selector = request.action === 'show' ? request.selector : 'current'
  const checkout = await selectCheckout(from, worktrees, selector)
  if (!checkout) return { ok: false, message: "oyakata: no matching checkout in this session's Git repository" }
  return { ok: true, message: request.json ? JSON.stringify({ root, ...checkout }, null, 2) : display(checkout) }
}
