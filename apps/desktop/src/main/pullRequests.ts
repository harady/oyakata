// The pull requests of the repositories sessions work in, looked up with the GitHub CLI
// (`gh`), as signed in on this computer. One `gh pr list` per repository gives every
// branch's pull request. Without `gh`, signed out, or with a repository not on GitHub, there
// are none to show; a lookup that fails keeps what was found before and is not tried again
// for a while. A person can explicitly close, reopen or merge the pull request of a session's branch
// (now, or by GitHub's auto-merge once checks and reviews allow), and ask people to review it.

import { execFileHidden } from '../shared/hiddenChild'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
import {
  type GithubReference,
  actionsJobOf,
  failingChecks,
  FIX_LOG_CHECKS,
  fixChecksMessage,
  gitHubReadError,
  isGitHubLogin,
  logTail,
  MERGE_METHODS,
  mergeMethodOf,
  parseGitHubBudget,
  parsePullRequestActivity,
  parsePullRequestChecks,
  parsePullRequestCommits,
  parsePullRequestFiles,
  parsePullRequestNumbers,
  parsePullRequests,
  parsePullRequestView,
  parseProjectPullRequests,
  PROJECT_PULL_REQUEST_FIELDS,
  PROJECT_PULL_REQUEST_LIMIT,
  pullRequestActivityArgs,
  pullRequestAsked,
  pullRequestToMerge,
  reviewerChoices,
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
import { GITHUB_REACTIONS, type GithubReferencesReply, type GitHubIssue, type PullRequestReviewComment, type PullRequestStateReply, type PullRequestMergeView, type PullRequestPartsReply, type PullRequestReviewers, type ProjectPullRequestsReply, type PublishResult, type PullRequestDraft, type PullRequestDraftResult, type RepositoryDraft, type ReviewCommentWrite } from '../shared/api'

/** After a failed lookup (no gh, signed out, offline, rate limited), the repository is left alone this long. */
const RETRY_AFTER_MS = 10 * 60_000
const GH_TIMEOUT_MS = 20_000
const RATE_LIMIT_PAUSE_MS = 60_000
let rateLimitedUntil = 0

const found = new Map<string, Record<string, PullRequest>>()
/** The pull request a person tied to a session's branch by hand: repository → branch → number (see pullRequestsOf). */
const tied = new Map<string, Map<string, number>>()
/** What each repository's lookup last used of `tied`: a change of it is looked up again at once. */
const tiedSeen = new Map<string, string>()
const failedAt = new Map<string, number>()
const looking = new Map<string, Promise<void>>()
const changing = new Set<string>()

async function listOf(root: string): Promise<string> {
  // The checks drive a stand-in list instead of gh.
  const stand = process.env.OYAKATA_E2E_PULL_REQUESTS
  if (stand) {
    const text = readFileSync(stand, 'utf8')
    const lists: unknown = JSON.parse(text)
    // One list for every repository, or one for each by its folder's name.
    return Array.isArray(lists) ? text : JSON.stringify((lists as Record<string, unknown>)[basename(root)] ?? [])
  }
  const result = await gh(root, ['pr', 'list', '--state', 'all', '--limit', '100', '--json', PULL_REQUEST_FIELDS], 8 * 1024 * 1024)
  if (result.failed) throw new Error(result.err)
  return result.out
}

/** One pull request by its number, when it is not among the latest hundred: asked of GitHub on its own. */
async function pullRequestByNumber(root: string, number: number): Promise<PullRequest | undefined> {
  // The checks drive a stand-in list: a number not in it is not there.
  if (process.env.OYAKATA_E2E_PULL_REQUESTS) return undefined
  const result = await gh(root, ['pr', 'view', String(number), '--json', PULL_REQUEST_FIELDS])
  return result.failed ? undefined : parsePullRequestNumbers(`[${result.out}]`)[number]
}

function look(root: string): Promise<void> {
  if (changing.has(root)) return Promise.resolve()
  const running = looking.get(root)
  if (running) return running
  const wanted = tied.get(root)
  tiedSeen.set(root, tiedKey(root))
  const p = listOf(root)
    .then(async (json) => {
      const byBranch = parsePullRequests(json)
      // A branch whose pull request a person named gets that one, whatever branch it comes from: every
      // action on it (merge, close, review) is then done on that pull request.
      if (wanted?.size) {
        const byNumber = parsePullRequestNumbers(json)
        for (const [branch, number] of wanted) {
          const pr = byNumber[number] ?? (await pullRequestByNumber(root, number))
          if (pr) byBranch[branch] = pr
        }
      }
      found.set(root, byBranch)
      failedAt.delete(root)
    })
    .catch(() => {
      failedAt.set(root, Date.now())
    })
    .finally(() => looking.delete(root))
  looking.set(root, p)
  return p
}

const tiedKey = (root: string) => JSON.stringify([...(tied.get(root) ?? [])].sort())

/**
 * Each repository's pull requests by branch, looked up again now (but not too often after a failure).
 * `links`: the pull requests people tied to branches by hand (all of them, as the window holds them;
 * left as they were when not given). A pull request tied is shown for its branch instead of the one
 * GitHub finds by the branch's name.
 */
export async function pullRequestsOf(roots: readonly unknown[], links?: unknown): Promise<Record<string, Record<string, PullRequest>>> {
  const wanted = [...new Set(roots.filter(isFullPath))].slice(0, 50)
  if (Array.isArray(links)) {
    for (const root of wanted) tied.delete(root)
    for (const link of links.slice(0, 500)) {
      const { root, branch, number } = (link ?? {}) as { root?: unknown; branch?: unknown; number?: unknown }
      if (typeof root !== 'string' || typeof branch !== 'string' || !wanted.includes(root) || !branch) continue
      if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number >= 10_000_000) continue
      tied.set(root, (tied.get(root) ?? new Map<string, number>()).set(branch, number))
    }
  }
  if (Date.now() >= rateLimitedUntil) {
    // One whose ties changed is looked up again at once, even after a failure; first after a lookup under way.
    const changed = wanted.filter((r) => tiedSeen.has(r) && tiedSeen.get(r) !== tiedKey(r))
    await Promise.all(changed.map((r) => looking.get(r)))
    changed.forEach((r) => failedAt.delete(r))
    await Promise.all(wanted.filter((r) => Date.now() - (failedAt.get(r) ?? 0) >= RETRY_AFTER_MS).map(look))
  }
  return Object.fromEntries(wanted.flatMap((r) => (found.has(r) ? [[r, found.get(r)!]] : [])))
}

/** The answer when no such pull request is there: a text the window translates, with its `{number}`. */
const NOT_IN_REPOSITORY = 'There is no pull request #{number} in this repository.'

/**
 * A pull request a person names to tie to a session's branch: "#42", "42" or its page's address. The
 * pull request as found in the session's own repository, or why it cannot be tied.
 */
export async function pullRequestToTie(root: unknown, text: unknown): Promise<{ ok: true; pullRequest: PullRequest } | { ok: false; error: string; number?: number }> {
  const asked = pullRequestAsked(text)
  if (typeof root !== 'string' || !isFullPath(root) || !asked) return { ok: false, error: 'Give a pull request as its number (#42) or the address of its page.' }
  const stand = process.env.OYAKATA_E2E_PULL_REQUESTS
  let pr: PullRequest | undefined
  if (stand) {
    pr = parsePullRequestNumbers(readFileSync(stand, 'utf8'))[asked.number]
  } else {
    const result = await gh(root, ['pr', 'view', String(asked.number), '--json', PULL_REQUEST_FIELDS])
    if (result.failed) return result.kind === 'failed' ? { ok: false, error: NOT_IN_REPOSITORY, number: asked.number } : { ok: false, error: GITHUB_READ_MESSAGES[result.kind] }
    pr = parsePullRequestNumbers(`[${result.out}]`)[asked.number]
  }
  if (!pr) return { ok: false, error: NOT_IN_REPOSITORY, number: asked.number }
  // An address names its repository: the same one the number was found in.
  if (asked.repo && !pr.url.toLowerCase().startsWith(`https://github.com/${asked.repo}/pull/`)) return { ok: false, error: 'That pull request is in another repository.' }
  return { ok: true, pullRequest: pr }
}

/**
 * The commits a branch's merged pull requests had as their head, newest first; empty when there
 * is none or GitHub cannot be asked. A squash or rebase merge leaves the branch's own commits in
 * no other branch, so only this says that what it held went in.
 */
export async function mergedPullRequestHeads(root: string, branch: string): Promise<string[]> {
  if (!branch || branch.startsWith('-')) return []
  // The checks drive a stand-in file (branch → heads) instead of gh.
  const stand = process.env.OYAKATA_E2E_MERGED_HEADS
  if (stand) {
    try {
      const heads = (JSON.parse(readFileSync(stand, 'utf8')) as Record<string, unknown>)[branch]
      return Array.isArray(heads) ? heads.filter((h): h is string => typeof h === 'string') : []
    } catch {
      return []
    }
  }
  const result = await gh(root, ['pr', 'list', '--head', branch, '--state', 'merged', '--limit', '10', '--json', 'headRefOid'])
  if (result.failed) return []
  try {
    const list: unknown = JSON.parse(result.out)
    return Array.isArray(list) ? list.flatMap((item) => (typeof (item as { headRefOid?: unknown })?.headRefOid === 'string' ? [(item as { headRefOid: string }).headRefOid] : [])) : []
  } catch {
    return []
  }
}

/** The page of a branch's pull request, as last looked up; null when there is none. */
export function pullRequestPage(root: unknown, branch: unknown): string | null {
  if (typeof root !== 'string' || typeof branch !== 'string') return null
  return found.get(root)?.[branch]?.url ?? null
}

/**
 * A pull request the app has found in the repository, by its number: a session's branch's, or one
 * its project's list read. Only these are read or written by number, never one the page names.
 */
function knownPullRequest(root: string, number: number): PullRequest | undefined {
  const ofBranch = Object.values(found.get(root) ?? {}).find((pr) => pr.number === number)
  if (ofBranch) return ofBranch
  const listed = projectPullsRead.get(root)?.reply
  const pr = listed?.ok ? listed.pulls.find((p) => p.number === number) : undefined
  return pr && { number: pr.number, state: pr.draft ? 'draft' : 'open', url: pr.url, title: pr.title, ...(pr.review ? { review: pr.review } : {}) }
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
    ? knownPullRequest(root, number) : undefined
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
  const pr = knownPullRequest(root, number)
  const asked = pullRequestAsked(pr?.url)
  if (!asked?.repo || asked.number !== number || asked.repo.split('/').some((part) => part === '.' || part === '..')) return null
  return { root, url: pr!.url, repository: `repos/${asked.repo}`, pull: `repos/${asked.repo}/pulls/${number}` }
}

function reviewRow(raw: unknown, pull: string): PullRequestReviewComment | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { id?: number; in_reply_to_id?: number; path?: string; line?: number; original_line?: number;
    body?: string; user?: { login?: string; type?: string }; author_association?: string; reactions?: { total_count?: number }; pull_request_url?: string }
  if (typeof r.pull_request_url !== 'string' || r.pull_request_url.toLowerCase() !== `https://api.github.com/${pull}` ||
      !Number.isSafeInteger(r.id) || r.id! <= 0 || typeof r.path !== 'string' || typeof r.body !== 'string') return null
  const line = r.line ?? r.original_line
  return { id: r.id!, replyTo: Number.isSafeInteger(r.in_reply_to_id) ? r.in_reply_to_id : undefined,
    path: r.path.slice(0, 1000), line: Number.isSafeInteger(line) ? line : undefined,
    body: r.body.slice(0, 8000), author: typeof r.user?.login === 'string' ? r.user.login.slice(0, 100) : '',
    reactions: Number.isSafeInteger(r.reactions?.total_count) ? r.reactions!.total_count! : 0,
    association: typeof r.author_association === 'string' ? r.author_association.slice(0, 40) : undefined, bot: r.user?.type === 'Bot' || undefined }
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

/** At most this many commits or files are read (GitHub's largest page): the pull request's page has the rest. */
const PARTS_LIMIT = 100

/**
 * A pull request's commits or the files it changes, read only when its view asks, for a pull
 * request already found for the repository. The isolated test serves them from a file (only in
 * a hidden run).
 */
export async function pullRequestParts(root: unknown, number: unknown, part: unknown): Promise<PullRequestPartsReply> {
  const target = reviewResource(root, number)
  if (!target || (part !== 'commits' && part !== 'files')) return { ok: false, error: 'There is no such pull request.' }
  try {
    const stand = process.env.OYAKATA_HIDDEN === '1' ? process.env.OYAKATA_E2E_PULL_REQUEST_PARTS : undefined
    let list: unknown
    if (stand) {
      list = (JSON.parse(readFileSync(stand, 'utf8')) as Record<string, unknown>)[part]
    } else {
      const result = await gh(target.root, ['api', '--hostname', 'github.com', `${target.pull}/${part}?per_page=${PARTS_LIMIT}`], 16 * 1024 * 1024)
      if (result.failed) return { ok: false, error: GITHUB_READ_MESSAGES[result.kind] }
      list = JSON.parse(result.out)
    }
    if (!Array.isArray(list)) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    const more = list.length >= PARTS_LIMIT
    return part === 'commits'
      ? { ok: true, part, commits: parsePullRequestCommits(list.slice(0, PARTS_LIMIT)), more }
      : { ok: true, part, files: parsePullRequestFiles(list.slice(0, PARTS_LIMIT)), more }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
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

// Only the signed-in user's namespace. Never send a credential to the renderer or put it in a URL.
const repositoryFixturePath = () => process.env.OYAKATA_HIDDEN === '1' ? process.env.OYAKATA_E2E_CREATE_REPOSITORY : undefined
type RepositoryFixture = { login: string; remote: string; error?: GitHubReadError; reply?: 'lost' | 'mismatch' | 'hold' }

export async function repositoryOwner(root: string, token?: string): Promise<{ ok: true; login: string } | { ok: false; error: string }> {
  try {
    const path = repositoryFixturePath()
    let login: string
    if (path) {
      const fixture: RepositoryFixture = JSON.parse(readFileSync(path, 'utf8'))
      if (fixture.error) return publishProblem(GITHUB_READ_MESSAGES[fixture.error])
      login = fixture.login
    } else {
      const account = await gh(root, ['api', '--hostname', 'github.com', 'user', '--jq', '.login'], 64 * 1024, false, { token })
      if (account.failed) return publishProblem(GITHUB_READ_MESSAGES[account.kind])
      login = account.out.trim()
    }
    return isGitHubLogin(login) ? { ok: true, login } : publishProblem(GITHUB_READ_MESSAGES.failed)
  } catch {
    return publishProblem(GITHUB_READ_MESSAGES.failed)
  }
}

export async function createGitHubRepository(root: string, draft: RepositoryDraft, stillCurrent: () => Promise<boolean>): Promise<
  { ok: true; url: string; remote: string } | Extract<PublishResult, { ok: false }>
> {
  const fullName = `${draft.login}/${draft.name}`
  const url = `https://github.com/${fullName}`
  const uncertain = (error: string) => ({ ...publishProblem(error), repositoryCreated: 'unknown' as const, detail: url })
  const lost = 'GitHub may have created the repository. Nothing was pushed. Check this address on GitHub before trying again.'
  let requested = false
  try {
    const path = repositoryFixturePath()
    const token = path ? undefined : await githubCredential(root) ?? undefined
    if (!path && !token) return publishProblem(GITHUB_READ_MESSAGES.authentication)
    const owner = await repositoryOwner(root, token)
    if (!owner.ok) return owner
    if (owner.login !== draft.login) return publishProblem('The GitHub account changed. Reopen this action and try again.')
    const protocol = path ? null : await gh(root, ['config', 'get', 'git_protocol', '--host', 'github.com'], 1024)
    let remote = protocol?.out.trim() === 'ssh' ? `git@github.com:${fullName}.git` : url + '.git'
    if (!await stillCurrent()) return publishProblem('The branch or its changes changed. Review the current state and try again.')
    const input = { name: draft.name, private: draft.private }
    // A lost response to this POST does not mean that nothing was created.
    requested = true
    let created: { full_name?: unknown; private?: unknown }
    if (path) {
      const fixture: RepositoryFixture = JSON.parse(readFileSync(path, 'utf8'))
      appendFileSync(path + '.writes', JSON.stringify({ login: owner.login, ...input }) + '\n')
      if (fixture.reply === 'hold') {
        const until = Date.now() + 10_000
        while (!existsSync(path + '.ready') && Date.now() < until) await new Promise((done) => setTimeout(done, 50))
        if (!existsSync(path + '.ready')) return uncertain(lost)
      }
      if (fixture.reply === 'lost') return uncertain(lost)
      created = { full_name: fullName, private: fixture.reply === 'mismatch' ? !input.private : input.private }
      remote = fixture.remote
    } else {
      const sent = await gh(root, ['api', '--hostname', 'github.com', '--method', 'POST', 'user/repos', '--input', '-'],
        1024 * 1024, false, { token, input: JSON.stringify(input) })
      if (sent.failed) {
        if (/HTTP 422/.test(sent.err)) return publishProblem('GitHub could not create the repository. Check the name and whether it is already taken.')
        if (/HTTP (400|401|403|404|429)\b/.test(sent.err)) return publishProblem(GITHUB_READ_MESSAGES[sent.kind])
        return uncertain(lost)
      }
      created = JSON.parse(sent.out)
    }
    if (created.full_name !== fullName || created.private !== draft.private) {
      return uncertain('GitHub returned different repository details. The repository may exist. Nothing was pushed. Check the owner, name and visibility on GitHub before trying again.')
    }
    return { ok: true, url, remote }
  } catch {
    return requested ? uncertain(lost) : publishProblem(GITHUB_READ_MESSAGES.failed)
  }
}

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

const CHANGED = 'The pull request changed. Open its menu again.'
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** The pull request shown for this branch, while it is still the one the person confirmed. */
async function shownPullRequest(root: unknown, branch: unknown, confirmedUrl: unknown) {
  if (typeof root !== 'string' || typeof branch !== 'string' || typeof confirmedUrl !== 'string') return null
  await looking.get(root)
  const pulls = found.get(root)
  const pr = pulls?.[branch]
  const asked = pullRequestAsked(confirmedUrl)
  if (!pulls || !pr || pr.url !== confirmedUrl || !asked?.repo || asked.number !== pr.number ||
    asked.repo.split('/').some((part) => part === '.' || part === '..')) return null
  return { root, branch, pr, repo: `repos/${asked.repo}`, pull: `repos/${asked.repo}/pulls/${pr.number}` }
}

/**
 * What GitHub would answer, for the isolated test (only in a hidden run): the pull request, its
 * repository, who is asked to review and who could be, the account, and a refusal to merge.
 * The writes asked of GitHub are kept beside it.
 */
interface LandFixture { pull?: unknown; repo?: unknown; requested?: unknown; assignees?: unknown; login?: string; refuse?: 'moved' | 'not-ready'
  refuseAuto?: 'not-allowed' | 'clean' | 'moved' | 'not-ready' }
const landFixturePath = () => process.env.OYAKATA_HIDDEN === '1' ? process.env.OYAKATA_E2E_PULL_REQUEST_LAND : undefined
function landFixture(): LandFixture | undefined {
  const path = landFixturePath()
  return path ? JSON.parse(readFileSync(path, 'utf8')) as LandFixture : undefined
}

async function ghRead(root: string, resource: string): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> {
  const result = await gh(root, ['api', '--hostname', 'github.com', resource], 1024 * 1024)
  return result.failed ? { ok: false, error: GITHUB_READ_MESSAGES[result.kind] } : { ok: true, value: JSON.parse(result.out) }
}

/** The signed-in account, which merges and asks for reviews. */
async function ghLogin(root: string, stand: LandFixture | undefined): Promise<{ ok: true; login: string } | { ok: false; error: string }> {
  const user = stand ? { ok: true as const, value: { login: stand.login } } : await ghRead(root, 'user')
  if (!user.ok) return user
  const login = (user.value as { login?: unknown } | null)?.login
  return isGitHubLogin(login) ? { ok: true, login } : { ok: false, error: GITHUB_READ_MESSAGES.authentication }
}

/** The branch's pull request as it stands for merging: the ways its repository allows, and what is in the way. */
export async function pullRequestMergeView(root: unknown, branch: unknown, confirmedUrl: unknown): Promise<PullRequestMergeView> {
  try {
    const target = await shownPullRequest(root, branch, confirmedUrl)
    if (!target) return { ok: false, error: CHANGED }
    const stand = landFixture()
    const [pull, repo, login] = await Promise.all([
      stand ? { ok: true as const, value: stand.pull } : ghRead(target.root, target.pull),
      stand ? { ok: true as const, value: stand.repo } : ghRead(target.root, target.repo),
      ghLogin(target.root, stand),
    ])
    if (!pull.ok) return pull
    if (!login.ok) return login
    // Without the repository's settings every way is offered, and GitHub refuses one it does not allow.
    const merge = pullRequestToMerge(pull.value, repo.ok ? repo.value : null, target.pr.number)
    return merge ? { ok: true, merge, login: login.login } : { ok: false, error: GITHUB_READ_MESSAGES.failed }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  }
}

/**
 * Merges the branch's pull request the way the person chose, only while its head is the commit
 * they saw (GitHub refuses it otherwise). The branch is kept: a worktree may still have it out.
 */
export async function mergePullRequest(root: unknown, branch: unknown, confirmedUrl: unknown, method: unknown, head: unknown): Promise<PullRequestStateReply> {
  if (typeof root !== 'string' || !MERGE_METHODS.some((m) => m === method) || typeof head !== 'string' || !COMMIT.test(head)) {
    return { ok: false, error: 'There is no such pull request.' }
  }
  if (changing.has(root)) return { ok: false, error: 'A pull request is already being updated.' }
  changing.add(root)
  try {
    const target = await shownPullRequest(root, branch, confirmedUrl)
    if (!target || (target.pr.state !== 'open' && target.pr.state !== 'draft')) return { ok: false, error: CHANGED }
    const stand = landFixture()
    let refused: 'moved' | 'not-ready' | undefined
    if (stand) {
      appendFileSync(landFixturePath() + '.writes', JSON.stringify({ merge: target.pull, method, head }) + '\n')
      refused = stand.refuse
    } else {
      const sent = await gh(target.root, ['api', '--hostname', 'github.com', '--method', 'PUT', `${target.pull}/merge`, '--input', '-', '--jq', '.merged'],
        64 * 1024, false, { input: JSON.stringify({ merge_method: method, sha: head }) })
      if (sent.failed) {
        refused = /HTTP 409/.test(sent.err) ? 'moved' : /HTTP 405/.test(sent.err) ? 'not-ready' : undefined
        if (!refused) return { ok: false, error: GITHUB_READ_MESSAGES[sent.kind] }
      } else if (sent.out.trim() !== 'true') {
        return { ok: false, error: GITHUB_READ_MESSAGES.failed }
      }
    }
    if (refused === 'moved') return { ok: false, error: 'The pull request has new commits. Open it again to see them before merging.' }
    if (refused === 'not-ready') return { ok: false, error: 'GitHub did not merge it: it is not ready yet (required checks, reviews or conflicts). Its page says what is missing.' }
    const pullRequest: PullRequest = { ...target.pr, state: 'merged' }
    found.set(target.root, { ...found.get(target.root), [target.branch]: pullRequest })
    checksRead.delete(checksKey(target.root, target.pr.number))
    return { ok: true, pullRequest }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  } finally {
    changing.delete(root)
  }
}

const AUTO_MERGE_ON = `mutation($id: ID!, $method: PullRequestMergeMethod!, $head: GitObjectID!) {
  enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: $method, expectedHeadOid: $head }) { pullRequest { autoMergeRequest { mergeMethod } } }
}`
const AUTO_MERGE_OFF = `mutation($id: ID!) {
  disablePullRequestAutoMerge(input: { pullRequestId: $id }) { pullRequest { autoMergeRequest { mergeMethod } } }
}`
type AutoMergeRefusal = 'not-allowed' | 'clean' | 'moved' | 'not-ready'
const AUTO_MERGE_REFUSED: Record<AutoMergeRefusal, string> = {
  'not-allowed': 'This repository does not allow auto-merge. It can be allowed in its settings on GitHub.',
  clean: 'It can be merged now, so there is nothing to wait for. Merge it instead.',
  moved: 'The pull request has new commits. Open it again to see them before merging.',
  'not-ready': 'GitHub did not turn on auto-merge for it now. Its page says why.',
}

/**
 * Turns GitHub's auto-merge on for the branch's pull request (it is merged the chosen way once
 * its checks and reviews allow, and only if its head is still the commit the person saw), or off
 * when method is null. Only for the pull request that was shown, while it is open.
 */
export async function autoMergePullRequest(root: unknown, branch: unknown, confirmedUrl: unknown, method: unknown, head: unknown): Promise<PullRequestStateReply> {
  const on = method !== null
  if (typeof root !== 'string' || (on && !MERGE_METHODS.some((m) => m === method)) || typeof head !== 'string' || !COMMIT.test(head)) {
    return { ok: false, error: 'There is no such pull request.' }
  }
  if (changing.has(root)) return { ok: false, error: 'A pull request is already being updated.' }
  changing.add(root)
  try {
    const target = await shownPullRequest(root, branch, confirmedUrl)
    if (!target || (target.pr.state !== 'open' && target.pr.state !== 'draft')) return { ok: false, error: CHANGED }
    const stand = landFixture()
    // Named by GitHub's id for it, read again now: the one in the dialog could be another's.
    const pull = stand ? { ok: true as const, value: stand.pull } : await ghRead(target.root, target.pull)
    if (!pull.ok) return pull
    const now = pullRequestToMerge(pull.value, null, target.pr.number)
    if (!now?.node) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    if (on && now.head !== head) return { ok: false, error: AUTO_MERGE_REFUSED.moved }
    let refused: AutoMergeRefusal | undefined
    let answer: unknown
    if (stand) {
      appendFileSync(landFixturePath() + '.writes', JSON.stringify({ autoMerge: target.pull, method, head }) + '\n')
      refused = on ? stand.refuseAuto : undefined
      answer = { data: { x: { pullRequest: { autoMergeRequest: on ? { mergeMethod: String(method).toUpperCase() } : null } } } }
    } else {
      const variables = on ? { id: now.node, method: String(method).toUpperCase(), head } : { id: now.node }
      const sent = await gh(target.root, ['api', '--hostname', 'github.com', 'graphql', '--input', '-'],
        64 * 1024, false, { input: JSON.stringify({ query: on ? AUTO_MERGE_ON : AUTO_MERGE_OFF, variables }) })
      if (sent.failed) {
        // GitHub answers in words (gh shows them, and prints the answer's errors): the refusals a person can act on.
        const said = `${sent.err}\n${sent.out}`
        refused = /auto[- ]?merge (?:is )?not allowed|auto[- ]?merge is disabled/i.test(said) ? 'not-allowed'
          : /clean status/i.test(said) ? 'clean'
          : /head (?:oid|sha|ref)|expected.*head/i.test(said) ? 'moved'
          : /GraphQL|"errors"/.test(said) ? 'not-ready' : undefined
        if (!refused) return { ok: false, error: GITHUB_READ_MESSAGES[sent.kind] }
      } else {
        answer = JSON.parse(sent.out)
      }
    }
    if (refused) return { ok: false, error: AUTO_MERGE_REFUSED[refused] }
    const data = (answer as { data?: Record<string, { pullRequest?: { autoMergeRequest?: { mergeMethod?: unknown } | null } } | null> } | null)?.data
    const result = data && Object.values(data)[0]?.pullRequest
    if (!result) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    const set = mergeMethodOf(result.autoMergeRequest?.mergeMethod)
    if (on ? set !== method : set !== undefined) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    const { autoMerge: _was, ...rest } = target.pr
    const pullRequest: PullRequest = set ? { ...rest, autoMerge: set } : rest
    found.set(target.root, { ...found.get(target.root), [target.branch]: pullRequest })
    return { ok: true, pullRequest }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  } finally {
    changing.delete(root)
  }
}

/** Who has been asked to review the branch's pull request, and who else in its repository could be. */
export async function pullRequestReviewers(root: unknown, branch: unknown, confirmedUrl: unknown): Promise<PullRequestReviewers> {
  try {
    const target = await shownPullRequest(root, branch, confirmedUrl)
    if (!target) return { ok: false, error: CHANGED }
    const stand = landFixture()
    const [requested, assignees, pull, login] = await Promise.all([
      stand ? { ok: true as const, value: stand.requested } : ghRead(target.root, `${target.pull}/requested_reviewers`),
      stand ? { ok: true as const, value: stand.assignees } : ghRead(target.root, `${target.repo}/assignees?per_page=100`),
      stand ? { ok: true as const, value: stand.pull } : ghRead(target.root, target.pull),
      ghLogin(target.root, stand),
    ])
    if (!requested.ok) return requested
    if (!pull.ok) return pull
    if (!login.ok) return login
    const author = (pull.value as { user?: { login?: unknown } } | null)?.user?.login
    // Without the list of assignable people, a name can still be typed.
    const choices = reviewerChoices(requested.value, assignees.ok ? assignees.value : [], isGitHubLogin(author) ? author : '')
    return { ok: true, ...choices, login: login.login }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  }
}

const MOST_REVIEWERS = 15

/** Asks these people to review the branch's pull request. Who is asked now, as GitHub answers. */
export async function requestPullRequestReviewers(root: unknown, branch: unknown, confirmedUrl: unknown, logins: unknown):
  Promise<{ ok: true; requested: string[] } | { ok: false; error: string }> {
  if (!Array.isArray(logins) || !logins.length || logins.length > MOST_REVIEWERS || !logins.every(isGitHubLogin)) {
    return { ok: false, error: 'Enter the GitHub user names to ask.' }
  }
  try {
    const target = await shownPullRequest(root, branch, confirmedUrl)
    if (!target || (target.pr.state !== 'open' && target.pr.state !== 'draft')) return { ok: false, error: CHANGED }
    const stand = landFixture()
    let answer: unknown
    if (stand) {
      appendFileSync(landFixturePath() + '.writes', JSON.stringify({ reviewers: target.pull, logins }) + '\n')
      const before = (stand.requested as { users?: unknown[] } | undefined)?.users ?? []
      answer = { requested_reviewers: [...before, ...logins.map((login) => ({ login }))] }
    } else {
      const sent = await gh(target.root, ['api', '--hostname', 'github.com', '--method', 'POST', `${target.pull}/requested_reviewers`, '--input', '-'],
        1024 * 1024, false, { input: JSON.stringify({ reviewers: logins }) })
      // 422: someone named cannot review it (not a collaborator, or its author).
      if (sent.failed) return { ok: false, error: /HTTP 422/.test(sent.err) ? 'GitHub could not ask them: each must be able to see the repository, and not be its author.' : GITHUB_READ_MESSAGES[sent.kind] }
      answer = JSON.parse(sent.out)
    }
    return { ok: true, requested: reviewerChoices({ users: (answer as { requested_reviewers?: unknown } | null)?.requested_reviewers }, [], '').requested }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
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

const REFERENCE_LIMIT = 40
/** The list for the `#` picker is read again no sooner than this; one that failed, no sooner than the second. */
const REFERENCES_FRESH_MS = 60_000
const REFERENCES_FAILED_MS = 5 * 60_000
const referencesRead = new Map<string, { at: number; reply: GithubReferencesReply }>()
const referencesReading = new Map<string, Promise<GithubReferencesReply>>()

/** A page address of this repository's pull requests and issues, as `gh` gives it; the title cut, the body never read. */
function referenceRow(kind: 'pull' | 'issue', row: unknown): GithubReference | null {
  const r = row as { number?: unknown; title?: unknown; state?: unknown; url?: unknown } | null
  if (!r || !Number.isSafeInteger(r.number) || (r.number as number) <= 0 || typeof r.title !== 'string' || typeof r.url !== 'string') return null
  const url = new RegExp(`^https://github\\.com/[\\w.-]+/[\\w.-]+/${kind === 'pull' ? 'pull' : 'issues'}/(\\d+)// The pull requests of the repositories sessions work in, looked up with the GitHub CLI
// (`gh`), as signed in on this computer. One `gh pr list` per repository gives every
// branch's pull request. Without `gh`, signed out, or with a repository not on GitHub, there
// are none to show; a lookup that fails keeps what was found before and is not tried again
// for a while. A person can explicitly close, reopen or merge the pull request of a session's branch
// (now, or by GitHub's auto-merge once checks and reviews allow), and ask people to review it.

import { execFileHidden } from '../shared/hiddenChild'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
import {
  actionsJobOf,
  failingChecks,
  FIX_LOG_CHECKS,
  fixChecksMessage,
  gitHubReadError,
  isGitHubLogin,
  logTail,
  MERGE_METHODS,
  mergeMethodOf,
  parseGitHubBudget,
  parsePullRequestActivity,
  parsePullRequestChecks,
  parsePullRequestCommits,
  parsePullRequestFiles,
  parsePullRequestNumbers,
  parsePullRequests,
  parsePullRequestView,
  parseProjectPullRequests,
  PROJECT_PULL_REQUEST_FIELDS,
  PROJECT_PULL_REQUEST_LIMIT,
  pullRequestActivityArgs,
  pullRequestAsked,
  pullRequestToMerge,
  reviewerChoices,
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
import { GITHUB_REACTIONS, type GitHubIssue, type PullRequestReviewComment, type PullRequestStateReply, type PullRequestMergeView, type PullRequestPartsReply, type PullRequestReviewers, type ProjectPullRequestsReply, type PublishResult, type PullRequestDraft, type PullRequestDraftResult, type RepositoryDraft, type ReviewCommentWrite } from '../shared/api'

/** After a failed lookup (no gh, signed out, offline, rate limited), the repository is left alone this long. */
const RETRY_AFTER_MS = 10 * 60_000
const GH_TIMEOUT_MS = 20_000
const RATE_LIMIT_PAUSE_MS = 60_000
let rateLimitedUntil = 0

const found = new Map<string, Record<string, PullRequest>>()
/** The pull request a person tied to a session's branch by hand: repository → branch → number (see pullRequestsOf). */
const tied = new Map<string, Map<string, number>>()
/** What each repository's lookup last used of `tied`: a change of it is looked up again at once. */
const tiedSeen = new Map<string, string>()
const failedAt = new Map<string, number>()
const looking = new Map<string, Promise<void>>()
const changing = new Set<string>()

async function listOf(root: string): Promise<string> {
  // The checks drive a stand-in list instead of gh.
  const stand = process.env.OYAKATA_E2E_PULL_REQUESTS
  if (stand) {
    const text = readFileSync(stand, 'utf8')
    const lists: unknown = JSON.parse(text)
    // One list for every repository, or one for each by its folder's name.
    return Array.isArray(lists) ? text : JSON.stringify((lists as Record<string, unknown>)[basename(root)] ?? [])
  }
  const result = await gh(root, ['pr', 'list', '--state', 'all', '--limit', '100', '--json', PULL_REQUEST_FIELDS], 8 * 1024 * 1024)
  if (result.failed) throw new Error(result.err)
  return result.out
}

/** One pull request by its number, when it is not among the latest hundred: asked of GitHub on its own. */
async function pullRequestByNumber(root: string, number: number): Promise<PullRequest | undefined> {
  // The checks drive a stand-in list: a number not in it is not there.
  if (process.env.OYAKATA_E2E_PULL_REQUESTS) return undefined
  const result = await gh(root, ['pr', 'view', String(number), '--json', PULL_REQUEST_FIELDS])
  return result.failed ? undefined : parsePullRequestNumbers(`[${result.out}]`)[number]
}

function look(root: string): Promise<void> {
  if (changing.has(root)) return Promise.resolve()
  const running = looking.get(root)
  if (running) return running
  const wanted = tied.get(root)
  tiedSeen.set(root, tiedKey(root))
  const p = listOf(root)
    .then(async (json) => {
      const byBranch = parsePullRequests(json)
      // A branch whose pull request a person named gets that one, whatever branch it comes from: every
      // action on it (merge, close, review) is then done on that pull request.
      if (wanted?.size) {
        const byNumber = parsePullRequestNumbers(json)
        for (const [branch, number] of wanted) {
          const pr = byNumber[number] ?? (await pullRequestByNumber(root, number))
          if (pr) byBranch[branch] = pr
        }
      }
      found.set(root, byBranch)
      failedAt.delete(root)
    })
    .catch(() => {
      failedAt.set(root, Date.now())
    })
    .finally(() => looking.delete(root))
  looking.set(root, p)
  return p
}

const tiedKey = (root: string) => JSON.stringify([...(tied.get(root) ?? [])].sort())

/**
 * Each repository's pull requests by branch, looked up again now (but not too often after a failure).
 * `links`: the pull requests people tied to branches by hand (all of them, as the window holds them;
 * left as they were when not given). A pull request tied is shown for its branch instead of the one
 * GitHub finds by the branch's name.
 */
export async function pullRequestsOf(roots: readonly unknown[], links?: unknown): Promise<Record<string, Record<string, PullRequest>>> {
  const wanted = [...new Set(roots.filter(isFullPath))].slice(0, 50)
  if (Array.isArray(links)) {
    for (const root of wanted) tied.delete(root)
    for (const link of links.slice(0, 500)) {
      const { root, branch, number } = (link ?? {}) as { root?: unknown; branch?: unknown; number?: unknown }
      if (typeof root !== 'string' || typeof branch !== 'string' || !wanted.includes(root) || !branch) continue
      if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number >= 10_000_000) continue
      tied.set(root, (tied.get(root) ?? new Map<string, number>()).set(branch, number))
    }
  }
  if (Date.now() >= rateLimitedUntil) {
    // One whose ties changed is looked up again at once, even after a failure; first after a lookup under way.
    const changed = wanted.filter((r) => tiedSeen.has(r) && tiedSeen.get(r) !== tiedKey(r))
    await Promise.all(changed.map((r) => looking.get(r)))
    changed.forEach((r) => failedAt.delete(r))
    await Promise.all(wanted.filter((r) => Date.now() - (failedAt.get(r) ?? 0) >= RETRY_AFTER_MS).map(look))
  }
  return Object.fromEntries(wanted.flatMap((r) => (found.has(r) ? [[r, found.get(r)!]] : [])))
}

/** The answer when no such pull request is there: a text the window translates, with its `{number}`. */
const NOT_IN_REPOSITORY = 'There is no pull request #{number} in this repository.'

/**
 * A pull request a person names to tie to a session's branch: "#42", "42" or its page's address. The
 * pull request as found in the session's own repository, or why it cannot be tied.
 */
export async function pullRequestToTie(root: unknown, text: unknown): Promise<{ ok: true; pullRequest: PullRequest } | { ok: false; error: string; number?: number }> {
  const asked = pullRequestAsked(text)
  if (typeof root !== 'string' || !isFullPath(root) || !asked) return { ok: false, error: 'Give a pull request as its number (#42) or the address of its page.' }
  const stand = process.env.OYAKATA_E2E_PULL_REQUESTS
  let pr: PullRequest | undefined
  if (stand) {
    pr = parsePullRequestNumbers(readFileSync(stand, 'utf8'))[asked.number]
  } else {
    const result = await gh(root, ['pr', 'view', String(asked.number), '--json', PULL_REQUEST_FIELDS])
    if (result.failed) return result.kind === 'failed' ? { ok: false, error: NOT_IN_REPOSITORY, number: asked.number } : { ok: false, error: GITHUB_READ_MESSAGES[result.kind] }
    pr = parsePullRequestNumbers(`[${result.out}]`)[asked.number]
  }
  if (!pr) return { ok: false, error: NOT_IN_REPOSITORY, number: asked.number }
  // An address names its repository: the same one the number was found in.
  if (asked.repo && !pr.url.toLowerCase().startsWith(`https://github.com/${asked.repo}/pull/`)) return { ok: false, error: 'That pull request is in another repository.' }
  return { ok: true, pullRequest: pr }
}

/**
 * The commits a branch's merged pull requests had as their head, newest first; empty when there
 * is none or GitHub cannot be asked. A squash or rebase merge leaves the branch's own commits in
 * no other branch, so only this says that what it held went in.
 */
export async function mergedPullRequestHeads(root: string, branch: string): Promise<string[]> {
  if (!branch || branch.startsWith('-')) return []
  // The checks drive a stand-in file (branch → heads) instead of gh.
  const stand = process.env.OYAKATA_E2E_MERGED_HEADS
  if (stand) {
    try {
      const heads = (JSON.parse(readFileSync(stand, 'utf8')) as Record<string, unknown>)[branch]
      return Array.isArray(heads) ? heads.filter((h): h is string => typeof h === 'string') : []
    } catch {
      return []
    }
  }
  const result = await gh(root, ['pr', 'list', '--head', branch, '--state', 'merged', '--limit', '10', '--json', 'headRefOid'])
  if (result.failed) return []
  try {
    const list: unknown = JSON.parse(result.out)
    return Array.isArray(list) ? list.flatMap((item) => (typeof (item as { headRefOid?: unknown })?.headRefOid === 'string' ? [(item as { headRefOid: string }).headRefOid] : [])) : []
  } catch {
    return []
  }
}

/** The page of a branch's pull request, as last looked up; null when there is none. */
export function pullRequestPage(root: unknown, branch: unknown): string | null {
  if (typeof root !== 'string' || typeof branch !== 'string') return null
  return found.get(root)?.[branch]?.url ?? null
}

/**
 * A pull request the app has found in the repository, by its number: a session's branch's, or one
 * its project's list read. Only these are read or written by number, never one the page names.
 */
function knownPullRequest(root: string, number: number): PullRequest | undefined {
  const ofBranch = Object.values(found.get(root) ?? {}).find((pr) => pr.number === number)
  if (ofBranch) return ofBranch
  const listed = projectPullsRead.get(root)?.reply
  const pr = listed?.ok ? listed.pulls.find((p) => p.number === number) : undefined
  return pr && { number: pr.number, state: pr.draft ? 'draft' : 'open', url: pr.url, title: pr.title, ...(pr.review ? { review: pr.review } : {}) }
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
    ? knownPullRequest(root, number) : undefined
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
  const pr = knownPullRequest(root, number)
  const asked = pullRequestAsked(pr?.url)
  if (!asked?.repo || asked.number !== number || asked.repo.split('/').some((part) => part === '.' || part === '..')) return null
  return { root, url: pr!.url, repository: `repos/${asked.repo}`, pull: `repos/${asked.repo}/pulls/${number}` }
}

function reviewRow(raw: unknown, pull: string): PullRequestReviewComment | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { id?: number; in_reply_to_id?: number; path?: string; line?: number; original_line?: number;
    body?: string; user?: { login?: string; type?: string }; author_association?: string; reactions?: { total_count?: number }; pull_request_url?: string }
  if (typeof r.pull_request_url !== 'string' || r.pull_request_url.toLowerCase() !== `https://api.github.com/${pull}` ||
      !Number.isSafeInteger(r.id) || r.id! <= 0 || typeof r.path !== 'string' || typeof r.body !== 'string') return null
  const line = r.line ?? r.original_line
  return { id: r.id!, replyTo: Number.isSafeInteger(r.in_reply_to_id) ? r.in_reply_to_id : undefined,
    path: r.path.slice(0, 1000), line: Number.isSafeInteger(line) ? line : undefined,
    body: r.body.slice(0, 8000), author: typeof r.user?.login === 'string' ? r.user.login.slice(0, 100) : '',
    reactions: Number.isSafeInteger(r.reactions?.total_count) ? r.reactions!.total_count! : 0,
    association: typeof r.author_association === 'string' ? r.author_association.slice(0, 40) : undefined, bot: r.user?.type === 'Bot' || undefined }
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

/** At most this many commits or files are read (GitHub's largest page): the pull request's page has the rest. */
const PARTS_LIMIT = 100

/**
 * A pull request's commits or the files it changes, read only when its view asks, for a pull
 * request already found for the repository. The isolated test serves them from a file (only in
 * a hidden run).
 */
export async function pullRequestParts(root: unknown, number: unknown, part: unknown): Promise<PullRequestPartsReply> {
  const target = reviewResource(root, number)
  if (!target || (part !== 'commits' && part !== 'files')) return { ok: false, error: 'There is no such pull request.' }
  try {
    const stand = process.env.OYAKATA_HIDDEN === '1' ? process.env.OYAKATA_E2E_PULL_REQUEST_PARTS : undefined
    let list: unknown
    if (stand) {
      list = (JSON.parse(readFileSync(stand, 'utf8')) as Record<string, unknown>)[part]
    } else {
      const result = await gh(target.root, ['api', '--hostname', 'github.com', `${target.pull}/${part}?per_page=${PARTS_LIMIT}`], 16 * 1024 * 1024)
      if (result.failed) return { ok: false, error: GITHUB_READ_MESSAGES[result.kind] }
      list = JSON.parse(result.out)
    }
    if (!Array.isArray(list)) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    const more = list.length >= PARTS_LIMIT
    return part === 'commits'
      ? { ok: true, part, commits: parsePullRequestCommits(list.slice(0, PARTS_LIMIT)), more }
      : { ok: true, part, files: parsePullRequestFiles(list.slice(0, PARTS_LIMIT)), more }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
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

// Only the signed-in user's namespace. Never send a credential to the renderer or put it in a URL.
const repositoryFixturePath = () => process.env.OYAKATA_HIDDEN === '1' ? process.env.OYAKATA_E2E_CREATE_REPOSITORY : undefined
type RepositoryFixture = { login: string; remote: string; error?: GitHubReadError; reply?: 'lost' | 'mismatch' | 'hold' }

export async function repositoryOwner(root: string, token?: string): Promise<{ ok: true; login: string } | { ok: false; error: string }> {
  try {
    const path = repositoryFixturePath()
    let login: string
    if (path) {
      const fixture: RepositoryFixture = JSON.parse(readFileSync(path, 'utf8'))
      if (fixture.error) return publishProblem(GITHUB_READ_MESSAGES[fixture.error])
      login = fixture.login
    } else {
      const account = await gh(root, ['api', '--hostname', 'github.com', 'user', '--jq', '.login'], 64 * 1024, false, { token })
      if (account.failed) return publishProblem(GITHUB_READ_MESSAGES[account.kind])
      login = account.out.trim()
    }
    return isGitHubLogin(login) ? { ok: true, login } : publishProblem(GITHUB_READ_MESSAGES.failed)
  } catch {
    return publishProblem(GITHUB_READ_MESSAGES.failed)
  }
}

export async function createGitHubRepository(root: string, draft: RepositoryDraft, stillCurrent: () => Promise<boolean>): Promise<
  { ok: true; url: string; remote: string } | Extract<PublishResult, { ok: false }>
> {
  const fullName = `${draft.login}/${draft.name}`
  const url = `https://github.com/${fullName}`
  const uncertain = (error: string) => ({ ...publishProblem(error), repositoryCreated: 'unknown' as const, detail: url })
  const lost = 'GitHub may have created the repository. Nothing was pushed. Check this address on GitHub before trying again.'
  let requested = false
  try {
    const path = repositoryFixturePath()
    const token = path ? undefined : await githubCredential(root) ?? undefined
    if (!path && !token) return publishProblem(GITHUB_READ_MESSAGES.authentication)
    const owner = await repositoryOwner(root, token)
    if (!owner.ok) return owner
    if (owner.login !== draft.login) return publishProblem('The GitHub account changed. Reopen this action and try again.')
    const protocol = path ? null : await gh(root, ['config', 'get', 'git_protocol', '--host', 'github.com'], 1024)
    let remote = protocol?.out.trim() === 'ssh' ? `git@github.com:${fullName}.git` : url + '.git'
    if (!await stillCurrent()) return publishProblem('The branch or its changes changed. Review the current state and try again.')
    const input = { name: draft.name, private: draft.private }
    // A lost response to this POST does not mean that nothing was created.
    requested = true
    let created: { full_name?: unknown; private?: unknown }
    if (path) {
      const fixture: RepositoryFixture = JSON.parse(readFileSync(path, 'utf8'))
      appendFileSync(path + '.writes', JSON.stringify({ login: owner.login, ...input }) + '\n')
      if (fixture.reply === 'hold') {
        const until = Date.now() + 10_000
        while (!existsSync(path + '.ready') && Date.now() < until) await new Promise((done) => setTimeout(done, 50))
        if (!existsSync(path + '.ready')) return uncertain(lost)
      }
      if (fixture.reply === 'lost') return uncertain(lost)
      created = { full_name: fullName, private: fixture.reply === 'mismatch' ? !input.private : input.private }
      remote = fixture.remote
    } else {
      const sent = await gh(root, ['api', '--hostname', 'github.com', '--method', 'POST', 'user/repos', '--input', '-'],
        1024 * 1024, false, { token, input: JSON.stringify(input) })
      if (sent.failed) {
        if (/HTTP 422/.test(sent.err)) return publishProblem('GitHub could not create the repository. Check the name and whether it is already taken.')
        if (/HTTP (400|401|403|404|429)\b/.test(sent.err)) return publishProblem(GITHUB_READ_MESSAGES[sent.kind])
        return uncertain(lost)
      }
      created = JSON.parse(sent.out)
    }
    if (created.full_name !== fullName || created.private !== draft.private) {
      return uncertain('GitHub returned different repository details. The repository may exist. Nothing was pushed. Check the owner, name and visibility on GitHub before trying again.')
    }
    return { ok: true, url, remote }
  } catch {
    return requested ? uncertain(lost) : publishProblem(GITHUB_READ_MESSAGES.failed)
  }
}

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

const CHANGED = 'The pull request changed. Open its menu again.'
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** The pull request shown for this branch, while it is still the one the person confirmed. */
async function shownPullRequest(root: unknown, branch: unknown, confirmedUrl: unknown) {
  if (typeof root !== 'string' || typeof branch !== 'string' || typeof confirmedUrl !== 'string') return null
  await looking.get(root)
  const pulls = found.get(root)
  const pr = pulls?.[branch]
  const asked = pullRequestAsked(confirmedUrl)
  if (!pulls || !pr || pr.url !== confirmedUrl || !asked?.repo || asked.number !== pr.number ||
    asked.repo.split('/').some((part) => part === '.' || part === '..')) return null
  return { root, branch, pr, repo: `repos/${asked.repo}`, pull: `repos/${asked.repo}/pulls/${pr.number}` }
}

/**
 * What GitHub would answer, for the isolated test (only in a hidden run): the pull request, its
 * repository, who is asked to review and who could be, the account, and a refusal to merge.
 * The writes asked of GitHub are kept beside it.
 */
interface LandFixture { pull?: unknown; repo?: unknown; requested?: unknown; assignees?: unknown; login?: string; refuse?: 'moved' | 'not-ready'
  refuseAuto?: 'not-allowed' | 'clean' | 'moved' | 'not-ready' }
const landFixturePath = () => process.env.OYAKATA_HIDDEN === '1' ? process.env.OYAKATA_E2E_PULL_REQUEST_LAND : undefined
function landFixture(): LandFixture | undefined {
  const path = landFixturePath()
  return path ? JSON.parse(readFileSync(path, 'utf8')) as LandFixture : undefined
}

async function ghRead(root: string, resource: string): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> {
  const result = await gh(root, ['api', '--hostname', 'github.com', resource], 1024 * 1024)
  return result.failed ? { ok: false, error: GITHUB_READ_MESSAGES[result.kind] } : { ok: true, value: JSON.parse(result.out) }
}

/** The signed-in account, which merges and asks for reviews. */
async function ghLogin(root: string, stand: LandFixture | undefined): Promise<{ ok: true; login: string } | { ok: false; error: string }> {
  const user = stand ? { ok: true as const, value: { login: stand.login } } : await ghRead(root, 'user')
  if (!user.ok) return user
  const login = (user.value as { login?: unknown } | null)?.login
  return isGitHubLogin(login) ? { ok: true, login } : { ok: false, error: GITHUB_READ_MESSAGES.authentication }
}

/** The branch's pull request as it stands for merging: the ways its repository allows, and what is in the way. */
export async function pullRequestMergeView(root: unknown, branch: unknown, confirmedUrl: unknown): Promise<PullRequestMergeView> {
  try {
    const target = await shownPullRequest(root, branch, confirmedUrl)
    if (!target) return { ok: false, error: CHANGED }
    const stand = landFixture()
    const [pull, repo, login] = await Promise.all([
      stand ? { ok: true as const, value: stand.pull } : ghRead(target.root, target.pull),
      stand ? { ok: true as const, value: stand.repo } : ghRead(target.root, target.repo),
      ghLogin(target.root, stand),
    ])
    if (!pull.ok) return pull
    if (!login.ok) return login
    // Without the repository's settings every way is offered, and GitHub refuses one it does not allow.
    const merge = pullRequestToMerge(pull.value, repo.ok ? repo.value : null, target.pr.number)
    return merge ? { ok: true, merge, login: login.login } : { ok: false, error: GITHUB_READ_MESSAGES.failed }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  }
}

/**
 * Merges the branch's pull request the way the person chose, only while its head is the commit
 * they saw (GitHub refuses it otherwise). The branch is kept: a worktree may still have it out.
 */
export async function mergePullRequest(root: unknown, branch: unknown, confirmedUrl: unknown, method: unknown, head: unknown): Promise<PullRequestStateReply> {
  if (typeof root !== 'string' || !MERGE_METHODS.some((m) => m === method) || typeof head !== 'string' || !COMMIT.test(head)) {
    return { ok: false, error: 'There is no such pull request.' }
  }
  if (changing.has(root)) return { ok: false, error: 'A pull request is already being updated.' }
  changing.add(root)
  try {
    const target = await shownPullRequest(root, branch, confirmedUrl)
    if (!target || (target.pr.state !== 'open' && target.pr.state !== 'draft')) return { ok: false, error: CHANGED }
    const stand = landFixture()
    let refused: 'moved' | 'not-ready' | undefined
    if (stand) {
      appendFileSync(landFixturePath() + '.writes', JSON.stringify({ merge: target.pull, method, head }) + '\n')
      refused = stand.refuse
    } else {
      const sent = await gh(target.root, ['api', '--hostname', 'github.com', '--method', 'PUT', `${target.pull}/merge`, '--input', '-', '--jq', '.merged'],
        64 * 1024, false, { input: JSON.stringify({ merge_method: method, sha: head }) })
      if (sent.failed) {
        refused = /HTTP 409/.test(sent.err) ? 'moved' : /HTTP 405/.test(sent.err) ? 'not-ready' : undefined
        if (!refused) return { ok: false, error: GITHUB_READ_MESSAGES[sent.kind] }
      } else if (sent.out.trim() !== 'true') {
        return { ok: false, error: GITHUB_READ_MESSAGES.failed }
      }
    }
    if (refused === 'moved') return { ok: false, error: 'The pull request has new commits. Open it again to see them before merging.' }
    if (refused === 'not-ready') return { ok: false, error: 'GitHub did not merge it: it is not ready yet (required checks, reviews or conflicts). Its page says what is missing.' }
    const pullRequest: PullRequest = { ...target.pr, state: 'merged' }
    found.set(target.root, { ...found.get(target.root), [target.branch]: pullRequest })
    checksRead.delete(checksKey(target.root, target.pr.number))
    return { ok: true, pullRequest }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  } finally {
    changing.delete(root)
  }
}

const AUTO_MERGE_ON = `mutation($id: ID!, $method: PullRequestMergeMethod!, $head: GitObjectID!) {
  enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: $method, expectedHeadOid: $head }) { pullRequest { autoMergeRequest { mergeMethod } } }
}`
const AUTO_MERGE_OFF = `mutation($id: ID!) {
  disablePullRequestAutoMerge(input: { pullRequestId: $id }) { pullRequest { autoMergeRequest { mergeMethod } } }
}`
type AutoMergeRefusal = 'not-allowed' | 'clean' | 'moved' | 'not-ready'
const AUTO_MERGE_REFUSED: Record<AutoMergeRefusal, string> = {
  'not-allowed': 'This repository does not allow auto-merge. It can be allowed in its settings on GitHub.',
  clean: 'It can be merged now, so there is nothing to wait for. Merge it instead.',
  moved: 'The pull request has new commits. Open it again to see them before merging.',
  'not-ready': 'GitHub did not turn on auto-merge for it now. Its page says why.',
}

/**
 * Turns GitHub's auto-merge on for the branch's pull request (it is merged the chosen way once
 * its checks and reviews allow, and only if its head is still the commit the person saw), or off
 * when method is null. Only for the pull request that was shown, while it is open.
 */
export async function autoMergePullRequest(root: unknown, branch: unknown, confirmedUrl: unknown, method: unknown, head: unknown): Promise<PullRequestStateReply> {
  const on = method !== null
  if (typeof root !== 'string' || (on && !MERGE_METHODS.some((m) => m === method)) || typeof head !== 'string' || !COMMIT.test(head)) {
    return { ok: false, error: 'There is no such pull request.' }
  }
  if (changing.has(root)) return { ok: false, error: 'A pull request is already being updated.' }
  changing.add(root)
  try {
    const target = await shownPullRequest(root, branch, confirmedUrl)
    if (!target || (target.pr.state !== 'open' && target.pr.state !== 'draft')) return { ok: false, error: CHANGED }
    const stand = landFixture()
    // Named by GitHub's id for it, read again now: the one in the dialog could be another's.
    const pull = stand ? { ok: true as const, value: stand.pull } : await ghRead(target.root, target.pull)
    if (!pull.ok) return pull
    const now = pullRequestToMerge(pull.value, null, target.pr.number)
    if (!now?.node) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    if (on && now.head !== head) return { ok: false, error: AUTO_MERGE_REFUSED.moved }
    let refused: AutoMergeRefusal | undefined
    let answer: unknown
    if (stand) {
      appendFileSync(landFixturePath() + '.writes', JSON.stringify({ autoMerge: target.pull, method, head }) + '\n')
      refused = on ? stand.refuseAuto : undefined
      answer = { data: { x: { pullRequest: { autoMergeRequest: on ? { mergeMethod: String(method).toUpperCase() } : null } } } }
    } else {
      const variables = on ? { id: now.node, method: String(method).toUpperCase(), head } : { id: now.node }
      const sent = await gh(target.root, ['api', '--hostname', 'github.com', 'graphql', '--input', '-'],
        64 * 1024, false, { input: JSON.stringify({ query: on ? AUTO_MERGE_ON : AUTO_MERGE_OFF, variables }) })
      if (sent.failed) {
        // GitHub answers in words (gh shows them, and prints the answer's errors): the refusals a person can act on.
        const said = `${sent.err}\n${sent.out}`
        refused = /auto[- ]?merge (?:is )?not allowed|auto[- ]?merge is disabled/i.test(said) ? 'not-allowed'
          : /clean status/i.test(said) ? 'clean'
          : /head (?:oid|sha|ref)|expected.*head/i.test(said) ? 'moved'
          : /GraphQL|"errors"/.test(said) ? 'not-ready' : undefined
        if (!refused) return { ok: false, error: GITHUB_READ_MESSAGES[sent.kind] }
      } else {
        answer = JSON.parse(sent.out)
      }
    }
    if (refused) return { ok: false, error: AUTO_MERGE_REFUSED[refused] }
    const data = (answer as { data?: Record<string, { pullRequest?: { autoMergeRequest?: { mergeMethod?: unknown } | null } } | null> } | null)?.data
    const result = data && Object.values(data)[0]?.pullRequest
    if (!result) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    const set = mergeMethodOf(result.autoMergeRequest?.mergeMethod)
    if (on ? set !== method : set !== undefined) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    const { autoMerge: _was, ...rest } = target.pr
    const pullRequest: PullRequest = set ? { ...rest, autoMerge: set } : rest
    found.set(target.root, { ...found.get(target.root), [target.branch]: pullRequest })
    return { ok: true, pullRequest }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  } finally {
    changing.delete(root)
  }
}

/** Who has been asked to review the branch's pull request, and who else in its repository could be. */
export async function pullRequestReviewers(root: unknown, branch: unknown, confirmedUrl: unknown): Promise<PullRequestReviewers> {
  try {
    const target = await shownPullRequest(root, branch, confirmedUrl)
    if (!target) return { ok: false, error: CHANGED }
    const stand = landFixture()
    const [requested, assignees, pull, login] = await Promise.all([
      stand ? { ok: true as const, value: stand.requested } : ghRead(target.root, `${target.pull}/requested_reviewers`),
      stand ? { ok: true as const, value: stand.assignees } : ghRead(target.root, `${target.repo}/assignees?per_page=100`),
      stand ? { ok: true as const, value: stand.pull } : ghRead(target.root, target.pull),
      ghLogin(target.root, stand),
    ])
    if (!requested.ok) return requested
    if (!pull.ok) return pull
    if (!login.ok) return login
    const author = (pull.value as { user?: { login?: unknown } } | null)?.user?.login
    // Without the list of assignable people, a name can still be typed.
    const choices = reviewerChoices(requested.value, assignees.ok ? assignees.value : [], isGitHubLogin(author) ? author : '')
    return { ok: true, ...choices, login: login.login }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  }
}

const MOST_REVIEWERS = 15

/** Asks these people to review the branch's pull request. Who is asked now, as GitHub answers. */
export async function requestPullRequestReviewers(root: unknown, branch: unknown, confirmedUrl: unknown, logins: unknown):
  Promise<{ ok: true; requested: string[] } | { ok: false; error: string }> {
  if (!Array.isArray(logins) || !logins.length || logins.length > MOST_REVIEWERS || !logins.every(isGitHubLogin)) {
    return { ok: false, error: 'Enter the GitHub user names to ask.' }
  }
  try {
    const target = await shownPullRequest(root, branch, confirmedUrl)
    if (!target || (target.pr.state !== 'open' && target.pr.state !== 'draft')) return { ok: false, error: CHANGED }
    const stand = landFixture()
    let answer: unknown
    if (stand) {
      appendFileSync(landFixturePath() + '.writes', JSON.stringify({ reviewers: target.pull, logins }) + '\n')
      const before = (stand.requested as { users?: unknown[] } | undefined)?.users ?? []
      answer = { requested_reviewers: [...before, ...logins.map((login) => ({ login }))] }
    } else {
      const sent = await gh(target.root, ['api', '--hostname', 'github.com', '--method', 'POST', `${target.pull}/requested_reviewers`, '--input', '-'],
        1024 * 1024, false, { input: JSON.stringify({ reviewers: logins }) })
      // 422: someone named cannot review it (not a collaborator, or its author).
      if (sent.failed) return { ok: false, error: /HTTP 422/.test(sent.err) ? 'GitHub could not ask them: each must be able to see the repository, and not be its author.' : GITHUB_READ_MESSAGES[sent.kind] }
      answer = JSON.parse(sent.out)
    }
    return { ok: true, requested: reviewerChoices({ users: (answer as { requested_reviewers?: unknown } | null)?.requested_reviewers }, [], '').requested }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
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

, 'i').exec(r.url)
  if (!url || Number(url[1]) !== r.number) return null
  const state = r.state === 'MERGED' ? 'merged' : r.state === 'CLOSED' ? 'closed' : r.state === 'OPEN' ? 'open' : null
  return state ? { kind, number: r.number as number, title: r.title.slice(0, 250), state, url: r.url } : null
}

/**
 * The repository's latest pull requests and issues for the `#` in a message box: two light `gh`
 * reads (number, title, state, address), at most once a minute for a repository, and nothing at
 * all while the last read failed (a folder not on GitHub, no `gh`, offline). Never read on a timer.
 */
export async function githubReferences(folder: unknown): Promise<GithubReferencesReply> {
  if (!isLocalPath(folder)) return { ok: false, error: 'There is no folder.' }
  const root = await repositoryRoot(folder)
  if (!root) return { ok: false, error: 'The folder is not in a git repository.' }
  const had = referencesRead.get(root)
  if (had && Date.now() - had.at < (had.reply.ok ? REFERENCES_FRESH_MS : REFERENCES_FAILED_MS)) return had.reply
  const running = referencesReading.get(root)
  if (running) return running
  const reading = (async (): Promise<GithubReferencesReply> => {
    try {
      const stand = process.env.OYAKATA_E2E_GITHUB_REFERENCES
      const fields = 'number,title,state,url'
      const [pulls, issues] = stand
        ? [{ out: JSON.stringify((JSON.parse(readFileSync(stand, 'utf8')) as { pulls?: unknown }).pulls ?? []), failed: false } as const, { out: JSON.stringify((JSON.parse(readFileSync(stand, 'utf8')) as { issues?: unknown }).issues ?? []), failed: false } as const]
        : await Promise.all([
            gh(root, ['pr', 'list', '--state', 'all', '--limit', String(REFERENCE_LIMIT), '--json', fields], 512 * 1024),
            gh(root, ['issue', 'list', '--state', 'all', '--limit', String(REFERENCE_LIMIT), '--json', fields], 512 * 1024),
          ])
      if (pulls.failed && issues.failed) return { ok: false, error: /none of the git remotes|no git remotes/i.test(pulls.err) ? 'This repository is not on GitHub.' : GITHUB_READ_MESSAGES[pulls.kind] }
      const rows = (kind: 'pull' | 'issue', result: { out: string; failed: boolean }): GithubReference[] => {
        if (result.failed) return []
        const list: unknown = JSON.parse(result.out)
        return Array.isArray(list) ? list.flatMap((row) => referenceRow(kind, row) ?? []) : []
      }
      // Newest first: gh lists each by the latest change, so the two are joined by number, the higher first.
      const references = [...rows('pull', pulls), ...rows('issue', issues)].sort((a, b) => b.number - a.number)
      return { ok: true, references }
    } catch {
      return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    }
  })().then((reply) => {
    referencesRead.set(root, { at: Date.now(), reply })
    return reply
  }).finally(() => referencesReading.delete(root))
  referencesReading.set(root, reading)
  return reading
}

/** The signed-in login, asked of GitHub once; it marks which pull requests are one's own or ask for one's review. */
let signedInLogin: Promise<string> | undefined

/**
 * A project's open pull requests, read when its list is opened or read again: one `gh pr list`
 * call, which brings each one's checks along. Nothing reads it on a timer.
 */
export async function projectPullRequests(folder: unknown, again: unknown): Promise<ProjectPullRequestsReply> {
  if (!isLocalPath(folder)) return { ok: false, error: 'There is no folder.' }
  const root = await repositoryRoot(folder)
  if (!root) return { ok: false, error: 'The folder is not in a git repository.' }
  // Opened again soon, the list is the one just read; reading again asks GitHub anew.
  const had = projectPullsRead.get(root)
  if (again !== true && had && Date.now() - had.at < PROJECT_PULLS_FRESH_MS) return had.reply
  const reply = await readProjectPullRequests(root)
  if (reply.ok) projectPullsRead.set(root, { at: Date.now(), reply })
  return reply
}

/** A project's list is read from GitHub again no sooner than this, unless the person asks. */
const PROJECT_PULLS_FRESH_MS = 30_000
const projectPullsRead = new Map<string, { at: number; reply: ProjectPullRequestsReply }>()

async function readProjectPullRequests(root: string): Promise<ProjectPullRequestsReply> {
  try {
    // The checks drive a stand-in: { login, pulls } instead of gh.
    const stand = process.env.OYAKATA_E2E_PROJECT_PULL_REQUESTS
    if (stand) {
      const fixture = JSON.parse(readFileSync(stand, 'utf8')) as { login?: string; pulls?: unknown; fail?: boolean }
      if (fixture.fail) return { ok: false, error: GITHUB_READ_MESSAGES.unreachable }
      return { ok: true, root, pulls: parseProjectPullRequests(JSON.stringify(fixture.pulls ?? []), fixture.login ?? '') }
    }
    const result = await gh(root, ['pr', 'list', '--state', 'open', '--limit', String(PROJECT_PULL_REQUEST_LIMIT), '--json', PROJECT_PULL_REQUEST_FIELDS], 8 * 1024 * 1024)
    if (result.failed) return { ok: false, error: /none of the git remotes|no git remotes/i.test(result.err) ? 'This repository is not on GitHub.' : GITHUB_READ_MESSAGES[result.kind] }
    signedInLogin ??= ghLogin(root, undefined).then((r) => (r.ok ? r.login : ''), () => '')
    const login = await signedInLogin
    if (!login) signedInLogin = undefined
    return { ok: true, root, pulls: parseProjectPullRequests(result.out, login) }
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

/** The checks last read for a branch's open pull request: what is held, nothing asked of GitHub. */
export function heldChecks(root: string, branch: string): { number: number; url: string; at: number; checks: PullRequestCheck[] } | undefined {
  const pr = found.get(root)?.[branch]
  if (!pr || (pr.state !== 'open' && pr.state !== 'draft')) return undefined
  const had = checksRead.get(checksKey(root, pr.number))
  return had?.checks.length ? { number: pr.number, url: pr.url, ...had } : undefined
}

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
    !knownPullRequest(root, number)) {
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
  const pr = knownPullRequest(root, number)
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
