// The pull requests of the repositories sessions work in, looked up with the GitHub CLI
// (`gh`), as signed in on this computer. One `gh pr list` per repository gives every
// branch's pull request. Without `gh`, signed out, or with a repository not on GitHub, there
// are none to show; a lookup that fails keeps what was found before and is not tried again
// for a while. A person can explicitly close or reopen the pull request of a session's branch.

import { execFileHidden } from '../shared/hiddenChild'
import { appendFileSync, readFileSync } from 'node:fs'
import {
  actionsJobOf,
  failingChecks,
  FIX_LOG_CHECKS,
  fixChecksMessage,
  gitHubReadError,
  logTail,
  parseGitHubBudget,
  parsePullRequestActivity,
  parsePullRequestChecks,
  parsePullRequests,
  parsePullRequestView,
  pullRequestActivityArgs,
  pullRequestAsked,
  PULL_REQUEST_CHECK_FIELDS,
  PULL_REQUEST_FIELDS,
  PULL_REQUEST_VIEW_FIELDS,
  type PullRequest,
  type GitHubReadError,
  type GitHubBudgetRow,
  type PullRequestActivity,
  type PullRequestCheck,
  type PullRequestToWorkOn,
} from '@oyakata/core'
import { isFullPath, isLocalPath } from './pathChecks'
import { repositoryRoot, SAFE_GIT_ENV } from './worktrees'
import { GITHUB_REACTIONS, type GitHubIssue, type PullRequestReviewComment, type PullRequestStateReply, type PublishResult, type PullRequestDraft, type PullRequestDraftResult, type ReviewCommentWrite } from '../shared/api'

/** After a failed lookup (no gh, signed out, offline, rate limited), the repository is left alone this long. */
const RETRY_AFTER_MS = 10 * 60_000
const GH_TIMEOUT_MS = 20_000
const RATE_LIMIT_PAUSE_MS = 60_000
let rateLimitedUntil = 0

const found = new Map<string, Record<string, PullRequest>>()
const failedAt = new Map<string, number>()
const looking = new Map<string, Promise<void>>()
const changing = new Set<string>()

async function listOf(root: string): Promise<string> {
  // The checks drive a stand-in list instead of gh.
  const stand = process.env.OYAKATA_E2E_PULL_REQUESTS
  if (stand) return Promise.resolve(readFileSync(stand, 'utf8'))
  const result = await gh(root, ['pr', 'list', '--state', 'all', '--limit', '100', '--json', PULL_REQUEST_FIELDS], 8 * 1024 * 1024)
  if (result.failed) throw new Error(result.err)
  return result.out
}

function look(root: string): Promise<void> {
  if (changing.has(root)) return Promise.resolve()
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
  const wanted = [...new Set(roots.filter(isFullPath))].slice(0, 50)
  if (Date.now() >= rateLimitedUntil) {
    await Promise.all(wanted.filter((r) => Date.now() - (failedAt.get(r) ?? 0) >= RETRY_AFTER_MS).map(look))
  }
  return Object.fromEntries(wanted.flatMap((r) => (found.has(r) ? [[r, found.get(r)!]] : [])))
}

/** The page of a branch's pull request, as last looked up; null when there is none. */
export function pullRequestPage(root: unknown, branch: unknown): string | null {
  if (typeof root !== 'string' || typeof branch !== 'string') return null
  return found.get(root)?.[branch]?.url ?? null
}

/** What `gh pr view` says of a pull request, as JSON; or why it said nothing. */
async function viewOf(root: string, n: number): Promise<{ json: string } | { error: string }> {
  // The checks drive a stand-in for gh: a file of pull requests by number.
  const stand = process.env.OYAKATA_E2E_PULL_REQUEST_VIEW
  if (stand) {
    const all = JSON.parse(readFileSync(stand, 'utf8')) as Record<string, unknown>
    return Promise.resolve(all[String(n)] ? { json: JSON.stringify(all[String(n)]) } : { error: 'There is no such pull request in this repository.' })
  }
  const result = await gh(root, ['pr', 'view', String(n), '--json', PULL_REQUEST_VIEW_FIELDS])
  if (!result.failed) return { json: result.out }
  // gh can end the message about a non-GitHub remote with a suggestion to sign in.
  if (/none of the git remotes|no git remotes|not a git repository/i.test(result.err)) return { error: 'This repository is not on GitHub.' }
  if (result.kind === 'not-found') return { error: 'There is no such pull request in this repository.' }
  return { error: GITHUB_READ_MESSAGES[result.kind] }
}

/**
 * The pull request a person names (its number, its page, or `gh pr checkout <n>`), in the
 * repository of a folder, as GitHub has it: to show before a worktree is made on it, and to make it.
 */
export async function viewPullRequest(folder: unknown, text: unknown): Promise<{ ok: true; pullRequest: PullRequestToWorkOn } | { ok: false; error: string }> {
  if (!isFullPath(folder)) return { ok: false, error: 'There is no folder.' }
  const asked = pullRequestAsked(text)
  if (!asked) return { ok: false, error: 'Enter a pull request number (#42) or URL.' }
  const root = await repositoryRoot(folder)
  if (!root) return { ok: false, error: 'The folder is not in a git repository.' }
  const got = await viewOf(root, asked.number)
  if ('error' in got) return { ok: false, error: got.error }
  const pullRequest = parsePullRequestView(got.json)
  if (!pullRequest) return { ok: false, error: 'The pull request could not be read.' }
  if (asked.repo && asked.repo !== pullRequest.repo) return { ok: false, error: 'That pull request is in another repository.' }
  return { ok: true, pullRequest }
}

// ---- Checks (CI) ------------------------------------------------------------------------

/** A pull request's checks are read again no sooner than this (asked for by several windows, or soon again). */
const CHECKS_FRESH_MS = 20_000
const checksRead = new Map<string, { at: number; checks: PullRequestCheck[] }>()
const checksReading = new Map<string, Promise<PullRequestCheck[] | null>>()

const GITHUB_READ_MESSAGES: Record<GitHubReadError, string> = {
  'missing-cli': 'The GitHub CLI (gh) is needed, signed in to GitHub. Install it from cli.github.com, then run gh auth login.',
  authentication: 'Sign in to GitHub with the GitHub CLI first (gh auth login).',
  forbidden: 'GitHub did not allow access. Check with gh auth status that the signed-in account can reach this repository.',
  'not-found': 'GitHub could not find this resource. It may be gone, or the signed-in account cannot see it.',
  'rate-limited': 'GitHub is limiting requests. Try again later.',
  unreachable: 'GitHub could not be reached. Check your internet connection, then try again.',
  failed: 'The GitHub request failed.',
}

/** A rate limit applies across repositories. The budget probe is still available on request. */
function gh(root: string | undefined, args: string[], maxBuffer = 4 * 1024 * 1024, budgetProbe = false, credential?: { token?: string; input?: string }):
  Promise<{ out: string; failed: false } | { out: string; err: string; kind: GitHubReadError; failed: true }> {
  if (!budgetProbe && Date.now() < rateLimitedUntil) {
    return Promise.resolve({ out: '', err: GITHUB_READ_MESSAGES['rate-limited'], kind: 'rate-limited', failed: true })
  }
  return new Promise((resolve) => {
    // gh runs git in the repository to find it on GitHub: no command its configuration names runs.
    const child = execFileHidden('gh', args, { cwd: root, timeout: GH_TIMEOUT_MS, maxBuffer,
      env: { ...process.env, ...SAFE_GIT_ENV, GH_PROMPT_DISABLED: '1', ...(credential?.token ? { GH_TOKEN: credential.token } : {}) },
    }, (err, stdout, stderr) => {
      const out = String(stdout ?? '')
      if (!err) return resolve({ out, failed: false })
      const why = String(stderr || err.message)
      const kind = gitHubReadError(why, err.code, 'killed' in err && err.killed === true)
      if (kind === 'rate-limited') rateLimitedUntil = Date.now() + RATE_LIMIT_PAUSE_MS
      resolve({ out, err: why, kind, failed: true })
    })
    if (credential?.input !== undefined) {
      child.stdin?.on('error', () => {})
      child.stdin?.end(credential.input)
    }
  })
}

type BudgetResult = { ok: true; rows: GitHubBudgetRow[] } | { ok: false; error: string }
let readingBudget: Promise<BudgetResult> | undefined

export function githubBudget(): Promise<BudgetResult> {
  if (readingBudget) return readingBudget
  readingBudget = (async (): Promise<BudgetResult> => {
    const stand = process.env.OYAKATA_E2E_GITHUB_BUDGET
    const result = stand ? { out: readFileSync(stand, 'utf8'), failed: false } as const
      : await gh(undefined, ['api', '--hostname', 'github.com', 'rate_limit'], 64 * 1024, true)
    if (result.failed) return { ok: false, error: GITHUB_READ_MESSAGES[result.kind] }
    const rows = parseGitHubBudget(result.out)
    return rows.length ? { ok: true, rows } : { ok: false, error: GITHUB_READ_MESSAGES.failed }
  })().finally(() => { readingBudget = undefined })
  return readingBudget
}

/** Review activity is fetched only when asked, for a pull request already found for the repository. */
export async function pullRequestActivity(root: unknown, number: unknown): Promise<
  { ok: true; activity: PullRequestActivity } | { ok: false; error: string }> {
  const pr = typeof root === 'string' && typeof number === 'number'
    ? Object.values(found.get(root) ?? {}).find((pr) => pr.number === number) : undefined
  if (typeof root !== 'string' || !pr) return { ok: false, error: 'There is no such pull request.' }
  const args = pullRequestActivityArgs(pr)
  if (!args) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  const stand = process.env.OYAKATA_E2E_PULL_REQUEST_VIEW
  const fixture = stand ? await viewOf(root, pr.number) : undefined
  const result = fixture ? ('json' in fixture ? { out: fixture.json, failed: false } as const : null)
    : await gh(root, args)
  if (!result) return { ok: false, error: 'There is no such pull request.' }
  if (result.failed) return { ok: false, error: GITHUB_READ_MESSAGES[result.kind] }
  const activity = parsePullRequestActivity(result.out)
  return activity ? { ok: true, activity } : { ok: false, error: GITHUB_READ_MESSAGES.failed }
}

type ReviewCommentResult = { ok: true; comments: PullRequestReviewComment[] } | { ok: false; error: string }
type ReviewActorResult = { ok: true; login: string } | { ok: false; error: string }
type ReviewWriteResult = { ok: true } | { ok: false; error: string }
const REVIEW_COMMENTS_LIMIT = 30
const writingReviewComments = new Set<string>()

function reviewResource(root: unknown, number: unknown) {
  if (typeof root !== 'string' || typeof number !== 'number') return null
  const pr = Object.values(found.get(root) ?? {}).find((pr) => pr.number === number)
  const asked = pullRequestAsked(pr?.url)
  if (!asked?.repo || asked.number !== number || asked.repo.split('/').some((part) => part === '.' || part === '..')) return null
  return { root, url: pr!.url, repository: `repos/${asked.repo}`, pull: `repos/${asked.repo}/pulls/${number}` }
}

function reviewRow(raw: unknown, pull: string): PullRequestReviewComment | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { id?: number; in_reply_to_id?: number; path?: string; line?: number; original_line?: number;
    body?: string; user?: { login?: string }; reactions?: { total_count?: number }; pull_request_url?: string }
  if (typeof r.pull_request_url !== 'string' || r.pull_request_url.toLowerCase() !== `https://api.github.com/${pull}` ||
      !Number.isSafeInteger(r.id) || r.id! <= 0 || typeof r.path !== 'string' || typeof r.body !== 'string') return null
  const line = r.line ?? r.original_line
  return { id: r.id!, replyTo: Number.isSafeInteger(r.in_reply_to_id) ? r.in_reply_to_id : undefined,
    path: r.path.slice(0, 1000), line: Number.isSafeInteger(line) ? line : undefined,
    body: r.body.slice(0, 8000), author: typeof r.user?.login === 'string' ? r.user.login.slice(0, 100) : '',
    reactions: Number.isSafeInteger(r.reactions?.total_count) ? r.reactions!.total_count! : 0 }
}

/** Fixtures serve the same REST records as gh. Never send a request while the review fixture is active. */
function reviewFixture(): { login: string; comments: unknown[]; fail?: boolean } | undefined {
  const stand = process.env.OYAKATA_E2E_REVIEW_COMMENTS
  if (stand) return JSON.parse(readFileSync(stand, 'utf8'))
}

export async function listPullRequestReviewComments(root: unknown, number: unknown): Promise<ReviewCommentResult> {
  const target = reviewResource(root, number)
  if (!target) return { ok: false, error: 'There is no such pull request.' }
  try {
    const stand = reviewFixture()
    const result = stand ? null : await gh(target.root, ['api', '--hostname', 'github.com',
      `${target.pull}/comments?per_page=${REVIEW_COMMENTS_LIMIT}&sort=created&direction=desc`])
    if (result?.failed) return { ok: false, error: GITHUB_READ_MESSAGES[result.kind] }
    const list: unknown = stand?.comments ?? JSON.parse(result?.out ?? 'null')
    if (!Array.isArray(list)) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    return { ok: true, comments: list.slice(0, REVIEW_COMMENTS_LIMIT)
      .map((row) => reviewRow(row, target.pull)).filter((row) => row !== null) }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  }
}

export async function pullRequestReviewActor(root: unknown, number: unknown, token?: string): Promise<ReviewActorResult> {
  const target = reviewResource(root, number)
  if (!target) return { ok: false, error: 'There is no such pull request.' }
  try {
    const stand = reviewFixture()
    const result = stand ? null : await gh(target.root, ['api', '--hostname', 'github.com', 'user', '--jq', '.login'], 32 * 1024, false, { token })
    if (result?.failed) return { ok: false, error: GITHUB_READ_MESSAGES[result.kind] }
    const login = (stand?.login ?? result?.out ?? '').trim()
    return /^[\w-]{1,100}$/.test(login) ? { ok: true, login } : { ok: false, error: GITHUB_READ_MESSAGES.authentication }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  }
}

export async function writePullRequestReviewComment(root: unknown, number: unknown, request: unknown): Promise<ReviewWriteResult> {
  const target = reviewResource(root, number)
  if (!target || !request || typeof request !== 'object') return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  const asked = request as Partial<ReviewCommentWrite>
  if (asked.url !== target.url) return { ok: false, error: 'The pull request changed. Open its menu again.' }
  if (!Number.isSafeInteger(asked.id) || asked.id! <= 0 || typeof asked.login !== 'string' || !/^[\w-]{1,100}$/.test(asked.login))
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  const body = 'body' in asked && typeof asked.body === 'string' ? asked.body.trim() : ''
  const reaction = 'reaction' in asked ? asked.reaction : undefined
  if (asked.kind === 'reply' ? !body || body.length > 8000 : asked.kind !== 'reaction' || !GITHUB_REACTIONS.some((value) => value === reaction)) {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  }
  const key = target.pull
  if (writingReviewComments.has(key)) return { ok: false, error: 'A GitHub response is still pending.' }
  writingReviewComments.add(key)
  try {
    const stand = reviewFixture()
    let token: string | undefined
    if (!stand) {
      // Pin the exact credential for both the account check and the write.
      token = await githubCredential(target.root) ?? undefined
      if (!token) return { ok: false, error: GITHUB_READ_MESSAGES.authentication }
    }
    const actor = await pullRequestReviewActor(root, number, token)
    if (!actor.ok) return actor
    if (actor.login.toLowerCase() !== asked.login.toLowerCase()) return { ok: false, error: 'The GitHub account changed. Reopen this action and try again.' }
    const comment = `${target.repository}/pulls/comments/${asked.id}`
    const read = stand ? null : await gh(target.root, ['api', '--hostname', 'github.com', comment], 1024 * 1024, false, { token })
    if (read?.failed) return { ok: false, error: GITHUB_READ_MESSAGES[read.kind] }
    const row = reviewRow(stand?.comments.find((record) => (record as { id?: unknown })?.id === asked.id) ??
      JSON.parse(read?.out ?? 'null'), target.pull)
    if (!row || row.id !== asked.id || (asked.kind === 'reply' && row.replyTo !== undefined)) {
      return { ok: false, error: 'This review comment is no longer available.' }
    }
    if (stand) {
      if (stand.fail) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
      // Keep the request available for the isolated test. Results are read from its fixture.
      appendFileSync(process.env.OYAKATA_E2E_REVIEW_COMMENTS + '.writes', JSON.stringify(asked) + '\n')
      return { ok: true }
    }
    const resource = asked.kind === 'reply' ? `${target.pull}/comments/${asked.id}/replies` : comment + '/reactions'
    const input = JSON.stringify(asked.kind === 'reply' ? { body } : { content: reaction })
    const sent = await gh(target.root, ['api', '--hostname', 'github.com', '--method', 'POST', resource, '--input', '-'],
      1024 * 1024, false, { token, input })
    return sent.failed ? { ok: false, error: GITHUB_READ_MESSAGES[sent.kind] } : { ok: true }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  } finally {
    writingReviewComments.delete(key)
  }
}

type CreateFixture = { login: string; repo: string; base: string; published?: string; url: string }
const createFixturePath = () => process.env.OYAKATA_HIDDEN === '1' ? process.env.OYAKATA_E2E_CREATE_PR : undefined
const createFixture = (): CreateFixture | undefined => {
  const fixture = createFixturePath()
  if (fixture) return JSON.parse(readFileSync(fixture, 'utf8'))
}

async function githubCredential(root: string): Promise<string | null> {
  const inherited = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
  if (inherited) return inherited
  const auth = await gh(root, ['auth', 'token', '--hostname', 'github.com'], 32 * 1024)
  return auth.failed ? null : auth.out.trim() || null
}

type PullRequestTargetResult = { ok: true; login: string; base: string } | { ok: false; error: string }
const publishProblem = (error: string) => ({ ok: false as const, error })

async function pullRequestTarget(root: string, repo: string, branch: string, head: string, fixture: CreateFixture | undefined, token?: string): Promise<PullRequestTargetResult> {
  let login: string
  let base: string
  let published: string | undefined
  if (fixture) {
    if (repo !== fixture.repo) return publishProblem('There is no such GitHub repository.')
    login = fixture.login
    base = fixture.base
    published = fixture.published
  } else {
    const account = await gh(root, ['api', '--hostname', 'github.com', 'user', '--jq', '.login'], 64 * 1024, false, { token })
    if (account.failed) return publishProblem(GITHUB_READ_MESSAGES[account.kind])
    login = account.out.trim()
    const found = await gh(root, ['api', '--hostname', 'github.com', `repos/${repo}`, '--jq', '.default_branch'], 128 * 1024, false, { token })
    if (found.failed) return publishProblem(GITHUB_READ_MESSAGES[found.kind])
    base = found.out.trim()
    const ref = branch.split('/').map(encodeURIComponent).join('/')
    const remote = await gh(root, ['api', '--hostname', 'github.com', `repos/${repo}/git/ref/heads/${ref}`, '--jq', '.object.sha'], 128 * 1024, false, { token })
    if (remote.failed && remote.kind !== 'not-found') return publishProblem(GITHUB_READ_MESSAGES[remote.kind])
    published = remote.failed ? undefined : remote.out.trim()
  }
  if (!/^[\w-]{1,100}$/.test(login) || !base || /[\s\0]/.test(base)) return publishProblem(GITHUB_READ_MESSAGES.failed)
  if (base === branch) return publishProblem('Choose a branch other than the default branch for a pull request.')
  if (published !== head) return publishProblem('Push this branch to origin before creating its pull request.')
  return { ok: true, login, base }
}

export async function prepareGitHubPullRequest(root: string, repo: string, branch: string, head: string): Promise<PullRequestDraftResult> {
  try {
    const context = await pullRequestTarget(root, repo, branch, head, createFixture())
    return context.ok ? { ok: true, draft: { login: context.login, base: context.base, title: branch.slice(0, 256), body: '' } } : context
  } catch {
    return publishProblem(GITHUB_READ_MESSAGES.failed)
  }
}

export async function createGitHubPullRequest(root: string, repo: string, branch: string, head: string, draft: PullRequestDraft): Promise<PublishResult> {
  try {
    const fixture = createFixture()
    const token = fixture ? undefined : await githubCredential(root) ?? undefined
    if (!fixture && !token) return publishProblem(GITHUB_READ_MESSAGES.authentication)
    const context = await pullRequestTarget(root, repo, branch, head, fixture, token)
    if (!context.ok) return context
    if (context.login.toLowerCase() !== draft.login.toLowerCase()) return publishProblem('The GitHub account changed. Reopen this action and try again.')
    if (context.base !== draft.base) return publishProblem('The default branch changed. Reopen this action and try again.')
    const input = { base: context.base, head: branch, title: draft.title.trim(), body: draft.body }
    let url: unknown
    if (fixture) {
      appendFileSync(createFixturePath() + '.writes', JSON.stringify({ repo, login: context.login, ...input }) + '\n')
      url = fixture.url
    } else {
      // The REST endpoint creates from the published ref; gh does not push or fork along the way.
      const sent = await gh(root, ['api', '--hostname', 'github.com', '--method', 'POST', `repos/${repo}/pulls`, '--input', '-'],
        1024 * 1024, false, { token, input: JSON.stringify(input) })
      if (sent.failed) return publishProblem(GITHUB_READ_MESSAGES[sent.kind])
      url = (JSON.parse(sent.out) as { html_url?: unknown }).html_url
    }
    const created = pullRequestAsked(url)
    return typeof url === 'string' && created?.repo === repo.toLowerCase() ? { ok: true, url } : publishProblem(GITHUB_READ_MESSAGES.failed)
  } catch {
    return publishProblem(GITHUB_READ_MESSAGES.failed)
  }
}

/** Only the exact pull request shown for this branch can be closed or reopened. */
export async function changePullRequestState(root: unknown, branch: unknown, confirmedUrl: unknown, state: unknown): Promise<PullRequestStateReply> {
  if (typeof root !== 'string' || typeof branch !== 'string' || typeof confirmedUrl !== 'string' || (state !== 'open' && state !== 'closed')) {
    return { ok: false, error: 'There is no such pull request.' }
  }
  if (changing.has(root)) return { ok: false, error: 'A pull request is already being updated.' }
  changing.add(root)
  try {
    await looking.get(root)
    const pulls = found.get(root)
    const pr = pulls?.[branch]
    const asked = pullRequestAsked(confirmedUrl)
    if (!pulls || !pr || pr.url !== confirmedUrl || !asked?.repo || asked.number !== pr.number ||
      (state === 'open' ? pr.state !== 'closed' : pr.state !== 'open' && pr.state !== 'draft')) {
      return { ok: false, error: 'The pull request changed. Open its menu again.' }
    }
    // The test uses the same cache and confirmation, with no network write.
    const fixture = process.env.OYAKATA_E2E_PULL_REQUESTS
    const result = fixture
      ? { out: JSON.stringify({ state, draft: false, merged: false }), failed: false } as const
      : await gh(root, ['api', '--hostname', 'github.com', '--method', 'PATCH',
        `repos/${asked.repo}/pulls/${pr.number}`, '-f', `state=${state}`, '--jq', '{state, draft, merged}'], 64 * 1024)
    if (result.failed) return { ok: false, error: GITHUB_READ_MESSAGES[result.kind] }
    const updated = JSON.parse(result.out) as { state?: unknown; draft?: unknown; merged?: unknown }
    if (updated.state !== state || typeof updated.draft !== 'boolean' || updated.merged !== false) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    const pullRequest: PullRequest = { ...pr, state: state === 'open' && updated.draft ? 'draft' : state }
    found.set(root, { ...pulls, [branch]: pullRequest })
    if (state === 'open') checksRead.delete(checksKey(root, pr.number))
    return { ok: true, pullRequest }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  } finally {
    changing.delete(root)
  }
}

const ISSUE_LIMIT = 50

/** Fetch a bounded list only when its project menu is used. */
export async function githubIssues(folder: unknown): Promise<{ ok: true; issues: GitHubIssue[] } | { ok: false; error: string }> {
  if (!isLocalPath(folder)) return { ok: false, error: 'There is no folder.' }
  const root = await repositoryRoot(folder)
  if (!root) return { ok: false, error: 'The folder is not in a git repository.' }
  try {
    const fixture = process.env.OYAKATA_E2E_GITHUB_ISSUES
    const result = fixture
      ? { out: readFileSync(fixture, 'utf8'), failed: false } as const
      : await gh(root, ['issue', 'list', '--state', 'all', '--limit', String(ISSUE_LIMIT), '--json', 'number,title,state,url,updatedAt'], 256 * 1024)
    if (result.failed) return { ok: false, error: GITHUB_READ_MESSAGES[result.kind] }
    const list: unknown = JSON.parse(result.out)
    if (!Array.isArray(list)) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    const issues: GitHubIssue[] = []
    for (const row of list.slice(0, ISSUE_LIMIT)) {
      if (!row || !Number.isSafeInteger(row.number) || row.number <= 0 || typeof row.title !== 'string' || typeof row.url !== 'string' ||
        (row.state !== 'OPEN' && row.state !== 'CLOSED') || typeof row.updatedAt !== 'string' || !Number.isFinite(Date.parse(row.updatedAt))) continue
      const url = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/(\d+)$/i.exec(row.url)
      if (!url || Number(url[1]) !== row.number) continue
      issues.push({ number: row.number, title: row.title.slice(0, 250), state: row.state === 'OPEN' ? 'open' : 'closed', url: row.url, updatedAt: row.updatedAt })
    }
    return { ok: true, issues }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  }
}

/** A pull request's checks as gh reports them; null when they cannot be read (no gh, offline), [] when it has none. */
function readChecks(root: string, n: number): Promise<PullRequestCheck[] | null> {
  // The checks drive a stand-in: a file of each pull request's checks, by number, read anew each time.
  const stand = process.env.OYAKATA_E2E_PULL_REQUEST_CHECKS
  if (stand) {
    const all = JSON.parse(readFileSync(stand, 'utf8')) as Record<string, unknown>
    return Promise.resolve(parsePullRequestChecks(JSON.stringify(all[String(n)] ?? [])))
  }
  return gh(root, ['pr', 'checks', String(n), '--json', PULL_REQUEST_CHECK_FIELDS]).then((r) => {
    // gh ends with an error code while checks fail or run; its JSON is what it says.
    const checks = parsePullRequestChecks(r.out)
    if (checks.length || /^\s*\[/.test(r.out)) return checks
    return r.failed && /no checks reported/i.test(r.err) ? [] : null
  })
}

const checksKey = (root: string, n: number) => `${root}\n${n}`

/**
 * The checks of some pull requests (each its repository and number), by `<root>\n<number>`:
 * read again unless read in the last few seconds. One that cannot be read is left out.
 */
export async function pullRequestChecks(items: unknown): Promise<Record<string, PullRequestCheck[]>> {
  const wanted = (Array.isArray(items) ? items : [])
    .flatMap((i) => {
      const o = (i ?? {}) as { root?: unknown; number?: unknown }
      return isFullPath(o.root) && typeof o.number === 'number' && Number.isInteger(o.number) && o.number > 0 ? [{ root: o.root, number: o.number }] : []
    })
    .slice(0, 20)
  const out: Record<string, PullRequestCheck[]> = {}
  await Promise.all(
    wanted.map(async ({ root, number }) => {
      const key = checksKey(root, number)
      const had = checksRead.get(key)
      if (had && Date.now() - had.at < CHECKS_FRESH_MS) {
        out[key] = had.checks
        return
      }
      let reading = checksReading.get(key)
      if (!reading) {
        reading = readChecks(root, number).finally(() => checksReading.delete(key))
        checksReading.set(key, reading)
      }
      const checks = await reading
      if (checks) {
        checksRead.set(key, { at: Date.now(), checks })
        out[key] = checks
      } else if (had) out[key] = had.checks
    }),
  )
  return out
}

/** How a failing GitHub Actions job's log ends; '' when it cannot be read. */
async function failedLog(root: string, check: PullRequestCheck): Promise<string> {
  const job = actionsJobOf(check.link)
  if (!job) return ''
  const args = ['run', 'view', job.run, '--repo', `github.com/${job.repo}`, '--job', job.job, '--log-failed']
  const stand = process.env.OYAKATA_E2E_CHECK_LOGS
  if (stand) return logTail(String((JSON.parse(readFileSync(stand, 'utf8')) as Record<string, unknown>)[JSON.stringify(args)] ?? ''))
  const r = await gh(root, args, 32 * 1024 * 1024)
  return r.failed && !r.out ? '' : logTail(r.out)
}

export async function pullRequestCheckLog(root: unknown, number: unknown, link: unknown): Promise<
  { ok: true; text: string } | { ok: false; error: string }> {
  if (typeof root !== 'string' || typeof number !== 'number' || typeof link !== 'string' || !actionsJobOf(link) ||
    !Object.values(found.get(root) ?? {}).some((pr) => pr.number === number)) {
    return { ok: false, error: 'Its checks could not be read.' }
  }
  const checks = (await pullRequestChecks([{ root, number }]))[checksKey(root, number)] ?? []
  const check = failingChecks(checks).find((check) => check.link === link)
  if (!check) return { ok: false, error: 'This check no longer has a failed job.' }
  const text = await failedLog(root, check)
  return text ? { ok: true, text } : { ok: false, error: 'The failed job log could not be read.' }
}

/**
 * The message asking a session's agent to fix its pull request's failing checks (see
 * fixChecksMessage in @oyakata/core): the checks read anew, and the logs of the first failing
 * GitHub Actions jobs. Only of a pull request the app has found for a branch.
 */
export async function fixChecksText(root: unknown, number: unknown): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  if (typeof root !== 'string' || typeof number !== 'number') return { ok: false, error: 'There is no such pull request.' }
  const pr = Object.values(found.get(root) ?? {}).find((p) => p.number === number)
  if (!pr) return { ok: false, error: 'There is no such pull request.' }
  checksRead.delete(checksKey(root, number))
  const checks = (await pullRequestChecks([{ root, number }]))[checksKey(root, number)]
  if (!checks) return { ok: false, error: Date.now() < rateLimitedUntil ? GITHUB_READ_MESSAGES['rate-limited'] : 'Its checks could not be read.' }
  const failing = failingChecks(checks)
  const logs: Record<string, string> = {}
  await Promise.all(
    failing.slice(0, FIX_LOG_CHECKS).map(async (c) => {
      const log = await failedLog(root, c)
      if (log) logs[c.name] = log
    }),
  )
  return { ok: true, text: fixChecksMessage({ number, title: pr.title ?? '', url: pr.url }, checks, logs) }
}
