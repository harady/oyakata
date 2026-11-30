// The pull requests of the repositories sessions work in, looked up with the GitHub CLI
// (`gh`), as signed in on this computer. One `gh pr list` per repository gives every
// branch's pull request. Without `gh`, signed out, or with a repository not on GitHub, there
// are none to show; a lookup that fails keeps what was found before and is not tried again
// for a while. The app only reads: it never changes a pull request.

import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { parsePullRequests, parsePullRequestView, pullRequestAsked, PULL_REQUEST_FIELDS, PULL_REQUEST_VIEW_FIELDS, type PullRequest, type PullRequestToWorkOn } from '@oyakata/core'
import { repositoryRoot, SAFE_GIT_ENV } from './worktrees'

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

/** What `gh pr view` says of a pull request, as JSON; or why it said nothing. */
function viewOf(root: string, n: number): Promise<{ json: string } | { error: string }> {
  // The checks drive a stand-in for gh: a file of pull requests by number.
  const stand = process.env.OYAKATA_E2E_PULL_REQUEST_VIEW
  if (stand) {
    const all = JSON.parse(readFileSync(stand, 'utf8')) as Record<string, unknown>
    return Promise.resolve(all[String(n)] ? { json: JSON.stringify(all[String(n)]) } : { error: 'There is no such pull request in this repository.' })
  }
  return new Promise((resolve) =>
    execFile(
      'gh',
      ['pr', 'view', String(n), '--json', PULL_REQUEST_VIEW_FIELDS],
      { cwd: root, timeout: GH_TIMEOUT_MS, windowsHide: true, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, ...SAFE_GIT_ENV } },
      (err, stdout, stderr) => {
        if (!err) return resolve({ json: String(stdout) })
        const said = String(stderr || err.message)
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return resolve({ error: 'The GitHub CLI (gh) is needed, signed in to GitHub.' })
        // Before signing in: gh's words for a remote on no GitHub host end by telling to sign in to one.
        if (/none of the git remotes|no git remotes|not a git repository/i.test(said)) return resolve({ error: 'This repository is not on GitHub.' })
        if (/could not resolve to a pullrequest|no pull requests? found/i.test(said)) return resolve({ error: 'There is no such pull request in this repository.' })
        if (/auth login|not logged in|authentication/i.test(said)) return resolve({ error: 'Sign in to GitHub with the GitHub CLI first (gh auth login).' })
        resolve({ error: said.trim().split(/\r?\n/)[0] || 'gh pr view failed.' })
      },
    ),
  )
}

/**
 * The pull request a person names (its number, its page, or `gh pr checkout <n>`), in the
 * repository of a folder, as GitHub has it: to show before a worktree is made on it, and to make it.
 */
export async function viewPullRequest(folder: unknown, text: unknown): Promise<{ ok: true; pullRequest: PullRequestToWorkOn } | { ok: false; error: string }> {
  if (typeof folder !== 'string' || !isAbsolute(folder)) return { ok: false, error: 'There is no folder.' }
  const asked = pullRequestAsked(text)
  if (!asked) return { ok: false, error: 'Type a pull request’s number (#42) or its address.' }
  const root = await repositoryRoot(folder)
  if (!root) return { ok: false, error: 'The folder is not in a git repository.' }
  const got = await viewOf(root, asked.number)
  if ('error' in got) return { ok: false, error: got.error }
  const pullRequest = parsePullRequestView(got.json)
  if (!pullRequest) return { ok: false, error: 'The pull request could not be read.' }
  if (asked.repo && asked.repo !== pullRequest.repo) return { ok: false, error: 'That pull request is in another repository.' }
  return { ok: true, pullRequest }
}
