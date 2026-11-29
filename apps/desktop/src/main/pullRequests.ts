// The pull requests of the repositories sessions work in, looked up with the GitHub CLI
// (`gh`), as signed in on this computer. One `gh pr list` per repository gives every
// branch's pull request. Without `gh`, signed out, or with a repository not on GitHub, there
// are none to show; a lookup that fails keeps what was found before and is not tried again
// for a while. The app only reads: it never changes a pull request.

import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { parsePullRequests, PULL_REQUEST_FIELDS, type PullRequest } from '@oyakata/core'
import { SAFE_GIT_ENV } from './worktrees'

/** After a failed lookup (no gh, signed out, offline, rate limited), the repository is left alone this long. */
const RETRY_AFTER_MS = 10 * 60_000
const GH_TIMEOUT_MS = 20_000

const found = new Map<string, Record<string, PullRequest>>()
const failedAt = new Map<string, number>()
const looking = new Map<string, Promise<void>>()

function listOf(root: string): Promise<string> {
  // The checks drive a stand-in list instead of gh.
  const stand = process.env.OYAKATA_E2E_PULL_REQUESTS
  if (stand) return Promise.resolve(readFileSync(stand, 'utf8'))
  return new Promise((resolve, reject) =>
    execFile(
      'gh',
      ['pr', 'list', '--state', 'all', '--limit', '100', '--json', PULL_REQUEST_FIELDS],
      // gh runs git in the repository to find it on GitHub: no command its configuration names runs.
      { cwd: root, timeout: GH_TIMEOUT_MS, windowsHide: true, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, ...SAFE_GIT_ENV } },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    ),
  )
}

function look(root: string): Promise<void> {
  const running = looking.get(root)
  if (running) return running
  const p = listOf(root)
    .then((json) => {
      found.set(root, parsePullRequests(json))
      failedAt.delete(root)
    })
    .catch(() => {
      failedAt.set(root, Date.now())
    })
    .finally(() => looking.delete(root))
  looking.set(root, p)
  return p
}

/** Each repository's pull requests by branch, looked up again now (but not too often after a failure). */
export async function pullRequestsOf(roots: readonly unknown[]): Promise<Record<string, Record<string, PullRequest>>> {
  const wanted = [...new Set(roots.filter((r): r is string => typeof r === 'string' && isAbsolute(r)))].slice(0, 50)
  await Promise.all(wanted.filter((r) => Date.now() - (failedAt.get(r) ?? 0) >= RETRY_AFTER_MS).map(look))
  return Object.fromEntries(wanted.flatMap((r) => (found.has(r) ? [[r, found.get(r)!]] : [])))
}

/** The page of a branch's pull request, as last looked up; null when there is none. */
export function pullRequestPage(root: unknown, branch: unknown): string | null {
  if (typeof root !== 'string' || typeof branch !== 'string') return null
  return found.get(root)?.[branch]?.url ?? null
}
