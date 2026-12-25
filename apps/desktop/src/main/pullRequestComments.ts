// The comments on a pull request's lines and on the pull request itself: read, and written,
// replied to or reacted to by the person, as the GitHub account signed in on this computer.

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { COMMENT_MAX, commentArrived, linesUnder, parseResolvedThreads, pullRequestAsked, RESOLVED_THREADS_QUERY, suggestionRange, threadOf, type CommentThere } from '@oyakata/core'
import { GITHUB_REACTIONS, type PullRequestReviewComment, type ReviewCommentWrite } from '../shared/api'
import { gh, githubCredential, GITHUB_READ_MESSAGES, knownPullRequest, noAnswer } from './pullRequests'

type ReviewCommentResult = { ok: true; /** There may be older ones, not read. */ more: boolean; comments: PullRequestReviewComment[] } | { ok: false; error: string }
type ReviewActorResult = { ok: true; login: string } | { ok: false; error: string }
type ReviewWriteResult = { ok: true } | { ok: false; error: string }
export const REVIEW_COMMENTS_LIMIT = 30
/** The same for a person who reads them: GitHub's largest page. */
const COMMENTS_READ = 100
const writingReviewComments = new Set<string>()

export function reviewResource(root: unknown, number: unknown) {
  if (typeof root !== 'string' || typeof number !== 'number') return null
  const pr = knownPullRequest(root, number)
  const asked = pullRequestAsked(pr?.url)
  if (!asked?.repo || asked.number !== number || asked.repo.split('/').some((part) => part === '.' || part === '..')) return null
  return { root, url: pr!.url, repository: `repos/${asked.repo}`, pull: `repos/${asked.repo}/pulls/${number}` }
}

export function reviewRow(raw: unknown, pull: string): PullRequestReviewComment | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { id?: number; in_reply_to_id?: number; path?: string; line?: number; original_line?: number;
    body?: string; user?: { login?: string; type?: string }; author_association?: string; reactions?: { total_count?: number }; pull_request_url?: string; created_at?: string; diff_hunk?: string }
  if (typeof r.pull_request_url !== 'string' || r.pull_request_url.toLowerCase() !== `https://api.github.com/${pull}`.toLowerCase() ||
      !Number.isSafeInteger(r.id) || r.id! <= 0 || typeof r.path !== 'string' || typeof r.body !== 'string') return null
  const line = r.line ?? r.original_line
  return { id: r.id!, replyTo: Number.isSafeInteger(r.in_reply_to_id) ? r.in_reply_to_id : undefined,
    path: r.path.slice(0, 1000), line: Number.isSafeInteger(line) ? line : undefined,
    body: r.body.slice(0, 8000), author: typeof r.user?.login === 'string' ? r.user.login.slice(0, 100) : '',
    reactions: Number.isSafeInteger(r.reactions?.total_count) ? r.reactions!.total_count! : 0,
    association: typeof r.author_association === 'string' ? r.author_association.slice(0, 40) : undefined, bot: r.user?.type === 'Bot' || undefined,
    at: typeof r.created_at === 'string' && Number.isFinite(Date.parse(r.created_at)) ? r.created_at : undefined,
    suggestion: suggestionRange(r),
    under: typeof r.diff_hunk === 'string' ? linesUnder(r.diff_hunk) : undefined }
}

/** Fixtures serve the same REST records as gh. Never send a request while the review fixture is active. */
interface ReviewFixture { login: string; comments: unknown[]; fail?: boolean; /** The first comments of the resolved threads; 'fail' when that cannot be read. */ resolved?: number[] | 'fail'; /** The answer to the next write is lost, after it arrived or before. */ lose?: 'after' | 'before' }
export function reviewFixture(): ReviewFixture | undefined {
  const stand = process.env.OYAKATA_E2E_REVIEW_COMMENTS
  if (stand) return JSON.parse(readFileSync(stand, 'utf8'))
}

/** A comment sent in the isolated test: written down, and there from then on unless it was lost on its way. */
function standInWrite(stand: ReviewFixture, asked: ReviewCommentWrite, body: string, pull: string): Awaited<ReturnType<typeof gh>> {
  const path = process.env.OYAKATA_E2E_REVIEW_COMMENTS!
  appendFileSync(path + '.writes', JSON.stringify(asked) + '\n')
  const { lose, ...rest } = stand
  if (lose !== 'before' && asked.kind === 'reply') {
    const root = stand.comments.find((c) => (c as { id?: unknown }).id === asked.id) as object
    rest.comments = [{ ...root, id: Date.now(), in_reply_to_id: asked.id, body, user: { login: stand.login }, reactions: undefined, created_at: new Date().toISOString() }, ...stand.comments]
  } else if (lose !== 'before' && asked.kind === 'comment' && process.env.OYAKATA_E2E_PULL_REQUEST_VIEW) {
    const view = process.env.OYAKATA_E2E_PULL_REQUEST_VIEW
    const all = JSON.parse(readFileSync(view, 'utf8')) as Record<string, { comments: unknown[] }>
    all[pull.split('/').pop()!]!.comments.push({ databaseId: Date.now(), author: { login: stand.login }, body, createdAt: new Date().toISOString() })
    writeFileSync(view, JSON.stringify(all))
  }
  writeFileSync(path, JSON.stringify(rest))
  return lose ? { out: '', err: 'timed out', kind: 'unreachable', failed: true } : { out: '{}', failed: false }
}

const CONVERSATION_QUERY = 'query($owner:String!,$repo:String!,$number:Int!) { repository(owner:$owner,name:$repo) { pullRequest(number:$number) {' +
  ' comments(last:50) { nodes { databaseId author { login } body } } } } }'

/** The newest comments there are now where one goes: under the comments on lines, or on the pull request itself. */
async function commentsThere(target: NonNullable<ReturnType<typeof reviewResource>>, onLines: boolean, stand: ReviewFixture | undefined, token?: string):
  Promise<{ ok: true; there: CommentThere[] } | { ok: false; error: string }> {
  const [, owner, repo] = target.repository.split('/')
  const number = target.pull.split('/').pop()!
  const read = stand ? { out: onLines ? JSON.stringify(stand.comments) : JSON.stringify((JSON.parse(readFileSync(process.env.OYAKATA_E2E_PULL_REQUEST_VIEW!, 'utf8')) as Record<string, { comments: unknown[] }>)[number]!.comments), failed: false } as const
    : await gh(target.root, onLines ? ['api', '--hostname', 'github.com', `${target.pull}/comments?per_page=100&sort=created&direction=desc`]
      : ['api', 'graphql', '--hostname', 'github.com', '-f', `query=${CONVERSATION_QUERY}`, '-f', `owner=${owner}`, '-f', `repo=${repo}`, '-F', `number=${number}`,
        '--jq', '.data.repository.pullRequest.comments.nodes'], 16 * 1024 * 1024, false, { token })
  if (read.failed) return { ok: false, error: GITHUB_READ_MESSAGES[read.kind] }
  const list: unknown = JSON.parse(read.out)
  if (!Array.isArray(list)) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  return { ok: true, there: list.flatMap((raw): CommentThere[] => {
    const c = raw as { id?: number; databaseId?: number; body?: string; user?: { login?: string }; author?: { login?: string }; in_reply_to_id?: number } | null
    const id = c?.databaseId ?? c?.id
    return typeof id === 'number' && typeof c?.body === 'string' ? [{ id, body: c.body, login: (c.author ?? c.user)?.login ?? '', ...(c.in_reply_to_id ? { replyTo: c.in_reply_to_id } : {}) }] : []
  }) }
}

function threadsRead(target: NonNullable<ReturnType<typeof reviewResource>>, token?: string) {
  const [, owner, repo] = target.repository.split('/')
  return gh(target.root, ['api', 'graphql', '--hostname', 'github.com', '-f', `query=${RESOLVED_THREADS_QUERY}`, '-f', `owner=${owner}`, '-f', `repo=${repo}`,
    '-F', `number=${target.pull.split('/').pop()!}`, '--jq', '.data.repository.pullRequest.reviewThreads.nodes'], 1024 * 1024, false, { token })
}

/** Whether each thread on the lines of a pull request is resolved, by its first comment; undefined when that cannot be read. */
export async function resolvedThreads(root: unknown, number: unknown): Promise<ReadonlyMap<number, boolean> | undefined> {
  const target = reviewResource(root, number)
  if (!target) return undefined
  try {
    const stand = reviewFixture()
    if (stand) {
      const done = stand.resolved ?? []
      return done === 'fail' ? undefined : new Map(stand.comments.map((c) => (c as { id: number }).id).map((id) => [id, done.includes(id)]))
    }
    const read = await threadsRead(target)
    return read.failed ? undefined : parseResolvedThreads(JSON.parse(read.out)) ?? undefined
  } catch {
    return undefined
  }
}

export const LOOK_AGAIN_MS = 1500

const resolving = (resolved: boolean) => `mutation($id: ID!) { x: ${resolved ? 'resolveReviewThread' : 'unresolveReviewThread'}(input: { threadId: $id }) { thread { isResolved } } }`

/** Marks the thread begun with this comment as resolved, or not any more. `url`: of the pull request the person was shown; `login`: only as this account. */
export async function resolvePullRequestThread(root: unknown, number: unknown, url: unknown, comment: unknown, resolved: unknown, login: unknown): Promise<ReviewWriteResult> {
  const target = reviewResource(root, number)
  if (!target || !Number.isSafeInteger(comment) || typeof resolved !== 'boolean' || typeof login !== 'string') return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  if (url !== target.url) return { ok: false, error: 'The pull request changed. Open its menu again.' }
  try {
    const stand = reviewFixture()
    const token = stand ? undefined : await githubCredential(target.root) ?? undefined
    if (!stand && !token) return { ok: false, error: GITHUB_READ_MESSAGES.authentication }
    const actor = await pullRequestReviewActor(root, number, token)
    if (!actor.ok) return actor
    if (actor.login.toLowerCase() !== login.toLowerCase()) return { ok: false, error: 'The GitHub account changed. Reopen this action and try again.' }
    if (stand) {
      if (stand.fail) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
      const others = (Array.isArray(stand.resolved) ? stand.resolved : []).filter((id) => id !== comment)
      appendFileSync(process.env.OYAKATA_E2E_REVIEW_COMMENTS! + '.writes', JSON.stringify({ thread: comment, resolved }) + '\n')
      writeFileSync(process.env.OYAKATA_E2E_REVIEW_COMMENTS!, JSON.stringify({ ...stand, resolved: resolved ? [...others, comment] : others }))
      return { ok: true }
    }
    const look = async () => {
      const read = await threadsRead(target, token)
      return read.failed ? read : { failed: false as const, thread: threadOf(JSON.parse(read.out), comment as number) }
    }
    const before = await look()
    if (before.failed) return { ok: false, error: GITHUB_READ_MESSAGES[before.kind] }
    if (!before.thread) return { ok: false, error: 'This review comment is no longer available.' }
    if (before.thread.resolved === resolved) return { ok: true }
    const sent = await gh(target.root, ['api', '--hostname', 'github.com', 'graphql', '--input', '-'],
      64 * 1024, false, { token, input: JSON.stringify({ query: resolving(resolved), variables: { id: before.thread.id } }) })
    if (!sent.failed) return { ok: true }
    // GitHub lets only some people do it, and says so in words.
    if (!noAnswer(sent)) return { ok: false, error: /FORBIDDEN|permission|not accessible/i.test(`${sent.err}\n${sent.out}`) ? 'GitHub did not change this conversation. You may not have permission in this repository.' : GITHUB_READ_MESSAGES[sent.kind] }
    // With no answer it may be done all the same. It can be asked again without harm.
    await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS))
    const after = await look()
    return !after.failed && after.thread?.resolved === resolved ? { ok: true } : { ok: false, error: 'GitHub did not answer. Try again.' }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  }
}

export async function listPullRequestReviewComments(root: unknown, number: unknown): Promise<ReviewCommentResult> {
  const target = reviewResource(root, number)
  if (!target) return { ok: false, error: 'There is no such pull request.' }
  try {
    const stand = reviewFixture()
    const result = stand ? null : await gh(target.root, ['api', '--hostname', 'github.com',
      `${target.pull}/comments?per_page=${COMMENTS_READ}&sort=created&direction=desc`], 16 * 1024 * 1024)
    if (result?.failed) return { ok: false, error: GITHUB_READ_MESSAGES[result.kind] }
    const list: unknown = stand?.comments ?? JSON.parse(result?.out ?? 'null')
    if (!Array.isArray(list)) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    return { ok: true, more: list.length >= COMMENTS_READ, comments: list.slice(0, COMMENTS_READ)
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
  const asked = request as ReviewCommentWrite
  if (asked.url !== target.url) return { ok: false, error: 'The pull request changed. Open its menu again.' }
  if ((asked.kind !== 'comment' && (!Number.isSafeInteger(asked.id) || asked.id <= 0)) || typeof asked.login !== 'string' || !/^[\w-]{1,100}$/.test(asked.login))
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  const body = 'body' in asked && typeof asked.body === 'string' ? asked.body.trim() : ''
  const reaction = 'reaction' in asked ? asked.reaction : undefined
  const written = asked.kind === 'comment' || asked.kind === 'reply'
  if (written ? !body || body.length > COMMENT_MAX || !Number.isSafeInteger(asked.above) || asked.above < 0 : asked.kind !== 'reaction' || !GITHUB_REACTIONS.some((value) => value === reaction)) {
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
    let resource = `${target.repository}/issues/${number as number}/comments`
    if (asked.kind !== 'comment') {
      const comment = `${target.repository}/pulls/comments/${asked.id}`
      const read = stand ? null : await gh(target.root, ['api', '--hostname', 'github.com', comment], 1024 * 1024, false, { token })
      if (read?.failed) return { ok: false, error: GITHUB_READ_MESSAGES[read.kind] }
      const row = reviewRow(stand?.comments.find((record) => (record as { id?: unknown })?.id === asked.id) ??
        JSON.parse(read?.out ?? 'null'), target.pull)
      if (!row || row.id !== asked.id || (asked.kind === 'reply' && row.replyTo !== undefined)) {
        return { ok: false, error: 'This review comment is no longer available.' }
      }
      resource = asked.kind === 'reply' ? `${target.pull}/comments/${asked.id}/replies` : comment + '/reactions'
    }
    // Sent before and its answer lost, the same words are there already: they are not sent again.
    const look = async () => {
      if (asked.kind === 'reaction') return { ok: true, arrived: false } as const
      const now = await commentsThere(target, asked.kind === 'reply', reviewFixture(), token)
      return now.ok ? { ok: true, arrived: commentArrived({ login: actor.login, body, above: asked.above, ...(asked.kind === 'reply' ? { replyTo: asked.id } : {}) }, now.there) } as const : now
    }
    const before = await look()
    if (!before.ok) return before
    if (before.arrived) return { ok: true }
    if (stand?.fail) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    const sent = stand ? standInWrite(stand, asked, body, target.pull)
      : await gh(target.root, ['api', '--hostname', 'github.com', '--method', 'POST', resource, '--input', '-'],
        1024 * 1024, false, { token, input: JSON.stringify(written ? { body } : { content: reaction }) })
    if (!sent.failed) return { ok: true }
    // Refused, or a reaction (GitHub keeps one of each a person, however often it is sent).
    if (!written || !noAnswer(sent)) return { ok: false, error: GITHUB_READ_MESSAGES[sent.kind] }
    // No answer: it may be there all the same.
    await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS))
    const after = await look().catch(() => ({ ok: false }) as const)
    if (after.ok && after.arrived) return { ok: true }
    return { ok: false, error: after.ok ? 'GitHub did not answer, and the comment is not there. Try again.' : 'GitHub did not answer, so it is not known whether the comment was sent. Trying again looks for it first.' }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  } finally {
    writingReviewComments.delete(key)
  }
}
