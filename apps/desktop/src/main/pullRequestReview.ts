// Sending a person's own review of a pull request to GitHub, through gh as they signed in to it.
// It goes in one request, about the commit they looked at; one whose answer was lost is looked for
// before it is ever sent again, so a second press cannot make a second review.

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { gitHubRefusal, lastReviewed, parseReviewStanding, parseUnsureReviews, REVIEW_STANDING_QUERY, reviewArrived, reviewRequest, reviewToSubmit, sameReview, type ReviewStanding, type ReviewToSubmit, type UnsureReview } from '@oyakata/core'
import type { PullRequestReviewSent, PullRequestReviewView } from '../shared/api'
import { readJsonKeepingUnreadable, writeFileInPlaceSync } from './fileInPlace'
import { forgetProjectPullRequests, gh, githubCredential, GITHUB_READ_MESSAGES, reviewResource } from './pullRequests'

type Target = NonNullable<ReturnType<typeof reviewResource>>
type Answer = Awaited<ReturnType<typeof gh>>

/**
 * What GitHub would answer, for the isolated test (only in a hidden run): how the pull request
 * stands, and a refusal or a lost answer for the next review. The reviews sent are kept beside it.
 */
interface ReviewFixture { answer: { data: { repository: { pullRequest: { reviews: { nodes: unknown[] } } } } }; refuse?: string; lose?: 'after' | 'before'; wait?: number }
const fixturePath = () => process.env.OYAKATA_HIDDEN === '1' ? process.env.OYAKATA_E2E_PULL_REQUEST_REVIEW : undefined

async function standIn(path: string, sent?: Record<string, unknown>): Promise<Answer> {
  const fixture = JSON.parse(readFileSync(path, 'utf8')) as ReviewFixture
  if (!sent) return { out: JSON.stringify(fixture.answer), failed: false }
  appendFileSync(path + '.writes', JSON.stringify(sent) + '\n')
  if (fixture.refuse) return { out: fixture.refuse, err: 'gh: Unprocessable Entity (HTTP 422)', kind: 'failed', failed: true }
  const { lose, wait, ...rest } = fixture
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait))
  if (lose !== 'before') {
    const state = { COMMENT: 'COMMENTED', APPROVE: 'APPROVED', REQUEST_CHANGES: 'CHANGES_REQUESTED' }[String(sent.event)]
    const viewer = (fixture.answer.data as unknown as { viewer: unknown }).viewer
    rest.answer.data.repository.pullRequest.reviews.nodes.push({ databaseId: Date.now(), state, body: sent.body ?? '', author: viewer, commit: { oid: sent.commit_id } })
  }
  writeFileSync(path, JSON.stringify(rest))
  return lose ? { out: '', err: 'timed out', kind: 'unreachable', failed: true } : { out: '{}', failed: false }
}

async function standingOf(target: Target, token?: string): Promise<{ ok: true; standing: ReviewStanding } | { ok: false; error: string }> {
  const [, owner, name] = target.repository.split('/')
  const stand = fixturePath()
  const read = stand ? await standIn(stand) : await gh(target.root, ['api', '--hostname', 'github.com', 'graphql', '--input', '-'], 4 * 1024 * 1024, false,
    { token, input: JSON.stringify({ query: REVIEW_STANDING_QUERY, variables: { owner, name, number: Number(target.pull.split('/').pop()) } }) })
  if (read.failed) return { ok: false, error: GITHUB_READ_MESSAGES[read.kind] }
  const standing = parseReviewStanding(JSON.parse(read.out))
  return standing ? { ok: true, standing } : { ok: false, error: GITHUB_READ_MESSAGES.failed }
}

const NO_SUCH = 'There is no such pull request.'
const ENDED = 'It is closed or merged already.'

/** The pull request as it stands now, for a review: its latest commit, and who would send it. */
export async function pullRequestReviewView(root: unknown, number: unknown, url: unknown): Promise<PullRequestReviewView> {
  try {
    const target = reviewResource(root, number)
    if (!target || target.url !== url) return { ok: false, error: NO_SUCH }
    const read = await standingOf(target)
    if (!read.ok) return read
    const { head, open, author, login } = read.standing
    const reviewed = lastReviewed(read.standing)
    return open ? { ok: true, head, login, own: author.toLowerCase() === login.toLowerCase(), ...(reviewed ? { reviewed } : {}) } : { ok: false, error: ENDED }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  }
}

const sending = new Set<string>()
/**
 * Reviews on their way, and those whose answer was lost, by pull request: looked for before another is
 * sent. In a file from before each goes: the app may end before it knows what became of one.
 */
let unsure: Map<string, UnsureReview> | undefined
const unsureFile = () => join(app.getPath('userData'), 'unsure-reviews.json')
/** At most this many are kept; the oldest goes first. */
const MOST_UNSURE = 30
const unsureReviews = () => unsure ??= new Map(Object.entries(parseUnsureReviews(readJsonKeepingUnreadable(unsureFile()))))

function setUnsure(pull: string, review: UnsureReview | undefined): void {
  const all = unsureReviews()
  if (!all.delete(pull) && !review) return
  if (review) all.set(pull, review)
  for (const old of [...all.keys()].slice(0, -MOST_UNSURE)) all.delete(old)
  try {
    writeFileInPlaceSync(unsureFile(), JSON.stringify(Object.fromEntries(all)), { backup: false })
  } catch (err) {
    console.warn('Oyakata could not note the review being sent:', err)
  }
}

const LOOK_AGAIN_MS = 1500

/**
 * `phone`: sent from one, whose answer may be lost on its way there though GitHub has the review.
 * So one that arrived is kept until the phone's next, and one sent `again` is looked for among the
 * reviews. The phone's and the computer's own are kept apart: what one sends leaves the other's to be found.
 */
export async function submitPullRequestReview(root: unknown, number: unknown, url: unknown, login: unknown, asked: unknown, phone?: { again: boolean }): Promise<PullRequestReviewSent> {
  const target = reviewResource(root, number)
  const review = reviewToSubmit(asked)
  if (!target || target.url !== url || !review || typeof login !== 'string') return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  const key = target.pull
  if (sending.has(key)) return { ok: false, error: 'A GitHub response is still pending.' }
  sending.add(key)
  const [own, other] = phone ? [`${key}#phone`, key] : [key, `${key}#phone`]
  /** GitHub has it. */
  const done = (before: readonly number[], review: ReviewToSubmit) => {
    setUnsure(own, phone ? { before, review, arrived: true } : undefined)
    forgetProjectPullRequests()
    return { ok: true } as const
  }
  try {
    const stand = fixturePath()
    // The same credential reads who is signed in and sends the review.
    const token = stand ? undefined : await githubCredential(target.root) ?? undefined
    if (!stand && !token) return { ok: false, error: GITHUB_READ_MESSAGES.authentication }
    const read = await standingOf(target, token)
    if (!read.ok) return read
    const now = read.standing
    if (now.login.toLowerCase() !== login.toLowerCase()) return { ok: false, error: 'The GitHub account changed. Reopen this action and try again.' }
    for (const at of [own, other]) {
      const lost = unsureReviews().get(at)
      if (!lost) continue
      const told = lost.arrived && (at === other || (phone && !phone.again))
      const arrived = !told && reviewArrived(lost, now)
      if (at === own) setUnsure(at, undefined)
      else if (arrived) setUnsure(at, { ...lost, arrived: true })
      if (arrived) return sameReview(lost.review, review) ? done(lost.before, review)
        : { ok: false, error: 'The review you sent before did arrive. Look at it before you send another.' }
    }
    if (!now.open) return { ok: false, error: ENDED }
    if (now.head !== review.head) return { ok: false, error: 'The pull request has new commits. Look at them before you send your review.', moved: true }
    const before = now.reviews.map((r) => r.id)
    const request = reviewRequest(review)
    setUnsure(own, { before, review })
    const sent = stand ? await standIn(stand, request) : await gh(target.root, ['api', '--hostname', 'github.com', '--method', 'POST', `${target.pull}/reviews`, '--input', '-'],
      4 * 1024 * 1024, false, { token, input: JSON.stringify(request) })
    if (!sent.failed) return done(before, review)
    if (sent.kind === 'rate-limited' || /HTTP 4\d\d/.test(sent.err)) {
      setUnsure(own, undefined)
      const said = sent.kind === 'rate-limited' ? '' : gitHubRefusal(sent.out)
      return said ? { ok: false, error: 'GitHub did not take the review: {said}', said } : { ok: false, error: GITHUB_READ_MESSAGES[sent.kind] }
    }
    // No answer: it may be there all the same.
    await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS))
    const after = await standingOf(target, token)
    if (after.ok && reviewArrived({ before, review }, after.standing)) return done(before, review)
    return { ok: false, error: after.ok ? 'GitHub did not answer, and the review is not there. Try again.' : 'GitHub did not answer, so it is not known whether the review was sent. Trying again looks for it first.' }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  } finally {
    sending.delete(key)
  }
}
