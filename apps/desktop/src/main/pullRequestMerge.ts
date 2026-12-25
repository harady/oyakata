// Merging a branch's pull request, now or once its checks pass, and asking people to review it,
// through the GitHub CLI. The pull request is the one shown for the branch (see pullRequests.ts),
// while it is still the one the person confirmed.

import { appendFileSync, readFileSync } from 'node:fs'
import { canDeleteMergedBranch, deleteGitHubBranch } from './mergedBranch'
import { MERGE_METHODS, isGitHubLogin, mergeMethodOf, pullRequestAsked, pullRequestToMerge, reviewerChoices, type MergeMethod, type PullRequest } from '@oyakata/core'
import type { UpdateBranchResult, PullRequestMergeView, PullRequestReviewers, PullRequestStateReply } from '../shared/api'
import { GITHUB_READ_MESSAGES, LOOK_AGAIN_MS, changing, checksKey, checksRead, found, gh, ghLogin, ghRead, githubCredential, listedPullRequest, looking, noAnswer, pullRequestChanged, pullRequestReviewActor, type LandFixture } from './pullRequests'

const CHANGED = 'The pull request changed. Open its menu again.'
const ACCOUNT_CHANGED = 'The GitHub account changed. Look at it again before merging.'
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/**
 * The pull request shown for this branch, while it is still the one the person confirmed; or one of
 * the project's list, which may have no branch here, or one of another's fork with the name of ours.
 */
async function shownPullRequest(root: unknown, branch: unknown, confirmedUrl: unknown) {
  if (typeof root !== 'string' || typeof branch !== 'string' || typeof confirmedUrl !== 'string') return null
  await looking.get(root)
  const own = found.get(root)?.[branch]
  const pr = own?.url === confirmedUrl ? own : listedPullRequest(root, (p) => p.url === confirmedUrl && p.head === branch)
  const asked = pullRequestAsked(confirmedUrl)
  if (!pr || !asked?.repo || asked.number !== pr.number ||
    asked.repo.split('/').some((part) => part === '.' || part === '..')) return null
  return { root, branch, pr, repo: `repos/${asked.repo}`, pull: `repos/${asked.repo}/pulls/${pr.number}` }
}

const landFixturePath = () => process.env.OYAKATA_HIDDEN === '1' ? process.env.OYAKATA_E2E_PULL_REQUEST_LAND : undefined
function landFixture(): LandFixture | undefined {
  const path = landFixturePath()
  return path ? JSON.parse(readFileSync(path, 'utf8')) as LandFixture : undefined
}

/** What GitHub holds of a pull request now, after a write to it: undefined when GitHub does not say. */
async function pullNow(root: string, pull: string): Promise<{ merged: boolean; autoMerge?: MergeMethod } | undefined> {
  const read = await ghRead(root, pull).catch(() => undefined)
  const now = read?.ok ? read.value as { merged?: unknown; auto_merge?: { merge_method?: unknown } | null } | null : undefined
  return typeof now?.merged === 'boolean' ? { merged: now.merged, autoMerge: mergeMethodOf(now.auto_merge?.merge_method) } : undefined
}

/** The credential of the very account the person was shown (`login`) before a write, or why not. */
async function credentialOf(root: string, number: number, stand: LandFixture | undefined, login: unknown, changed: string): Promise<{ ok: true; token?: string } | { ok: false; error: string }> {
  const token = stand ? undefined : (await githubCredential(root)) ?? undefined
  if (!stand && !token) return { ok: false, error: GITHUB_READ_MESSAGES.authentication }
  const actor = stand ? await ghLogin(root, stand) : await pullRequestReviewActor(root, number, token)
  if (!actor.ok) return actor
  return typeof login === 'string' && actor.login.toLowerCase() === login.toLowerCase() ? { ok: true, token } : { ok: false, error: changed }
}

/** Whether a pull request of this repository is being changed now. */
export const pullRequestChanging = (root: string): boolean => changing.has(root)

/** How often GitHub is asked again while it works out whether a pull request can be merged. */
const CHECKING_LOOKS = 2

/**
 * The branch's pull request as it stands for merging: the ways its repository allows, and what is in the way.
 * `settled`: about to be merged. Being asked can be what makes GitHub work out anew whether it can be
 * (its base branch moved, say), which takes a moment: then it is asked again.
 */
export async function pullRequestMergeView(root: unknown, branch: unknown, confirmedUrl: unknown, settled = false): Promise<PullRequestMergeView> {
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
    const settings = repo.ok ? repo.value : null
    let current = pull.value
    let merge = pullRequestToMerge(current, settings, target.pr.number)
    for (let looks = 0; settled && merge?.blocker === 'checking' && looks < CHECKING_LOOKS; looks++) {
      await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS))
      const now = stand ? { ok: true as const, value: landFixture()?.pull } : await ghRead(target.root, target.pull)
      if (!now.ok) return now
      current = now.value
      merge = pullRequestToMerge(current, settings, target.pr.number)
    }
    if (merge?.merged && target.pr.state !== 'merged') pullRequestChanged(target.root, target.branch, { ...target.pr, state: 'merged' })
    const offer = merge && !merge.blocker && !merge.autoMerge &&
      canDeleteMergedBranch(current, settings, target.repo.slice(6), target.pr.number, target.branch, merge.head) &&
      (stand || await unprotected(target, merge.head))
    const branchNotice = offer && !stand ? await otherPulls(target) : undefined
    return merge ? { ok: true, merge, login: login.login, ...(branchNotice ? { branchNotice } : offer ? { canDeleteBranch: true as const } : {}) } : { ok: false, error: GITHUB_READ_MESSAGES.failed }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  }
}

/**
 * Merges the branch's pull request the way the person chose, only while its head is the commit
 * they saw (GitHub refuses it otherwise). Only the remote branch may be deleted, by choice.
 * `login`: only as this account.
 */
export async function mergePullRequest(root: unknown, branch: unknown, confirmedUrl: unknown, method: unknown, head: unknown, login: unknown, remove = false): Promise<PullRequestStateReply> {
  if (typeof root !== 'string' || !MERGE_METHODS.some((m) => m === method) || typeof head !== 'string' || !COMMIT.test(head)) {
    return { ok: false, error: 'There is no such pull request.' }
  }
  if (changing.has(root)) return { ok: false, error: 'A pull request is already being updated.' }
  changing.add(root)
  try {
    const target = await shownPullRequest(root, branch, confirmedUrl)
    if (!target || (target.pr.state !== 'open' && target.pr.state !== 'draft')) return { ok: false, error: CHANGED }
    const stand = landFixture()
    const as = await credentialOf(target.root, target.pr.number, stand, login, ACCOUNT_CHANGED)
    if (!as.ok) return as
    let confirmed = !!stand
    let refused: 'moved' | 'not-ready' | undefined
    if (stand) {
      appendFileSync(landFixturePath() + '.writes', JSON.stringify({ merge: target.pull, method, head }) + '\n')
      refused = stand.refuse
    } else {
      const sent = await gh(target.root, ['api', '--hostname', 'github.com', '--method', 'PUT', `${target.pull}/merge`, '--input', '-', '--jq', '.merged'],
        64 * 1024, false, { token: as.token, input: JSON.stringify({ merge_method: method, sha: head }) })
      confirmed = !sent.failed && sent.out.trim() === 'true'
      const lost = sent.failed ? noAnswer(sent) : !confirmed
      if (sent.failed && !lost) {
        refused = /HTTP 409/.test(sent.err) ? 'moved' : /HTTP 405/.test(sent.err) ? 'not-ready' : undefined
        if (!refused) return { ok: false, error: GITHUB_READ_MESSAGES[sent.kind] }
      }
      // With no answer it may be merged all the same; one merged already is refused as not ready.
      if (lost || refused === 'not-ready') {
        if (lost) await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS))
        const now = await pullNow(target.root, target.pull)
        if (now?.merged) refused = undefined
        else if (lost) {
          return now ? { ok: false, error: 'GitHub did not answer. Oyakata checked, and the pull request is not merged. Try again.' }
            : { ok: false, why: 'unknown', error: 'GitHub did not answer, so it is not known whether the pull request was merged. Look at GitHub before you try again.' }
        }
      }
    }
    if (refused === 'moved') return { ok: false, why: 'moved', error: 'The pull request has new commits. Open it again to see them before merging.' }
    if (refused === 'not-ready') return { ok: false, error: 'GitHub did not merge it: it is not ready yet (required checks, reviews or conflicts). Its page says what is missing.' }
    const pullRequest: PullRequest = { ...target.pr, state: 'merged' }
    pullRequestChanged(target.root, target.branch, pullRequest)
    checksRead.delete(checksKey(target.root, target.pr.number))
    if (!remove) return { ok: true, pullRequest }
    const branchIssue = confirmed ? await removeAfterMerge(target, head, as.token, stand) : BRANCH_KEPT
    return { ok: true, pullRequest, ...(branchIssue ? { branchIssue } : {}) }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  } finally {
    changing.delete(root)
  }
}

/** Only the current pull request may name the base. Never push the result. */
export async function updatePullRequestBranch(root: unknown, branch: unknown, url: unknown, head: unknown, base: unknown, folder: string): Promise<UpdateBranchResult> {
  if (typeof root !== 'string' || changing.has(root)) return { ok: false, error: CHANGED }
  changing.add(root)
  try {
    const target = await shownPullRequest(root, branch, url)
    if (!target || target.pr.state !== 'open' || typeof head !== 'string' || typeof base !== 'string') return { ok: false, error: CHANGED }
    const stand = landFixture()
    const read = stand ? { ok: true as const, value: stand.pull } : await ghRead(root, target.pull)
    if (!read.ok) return read
    const pull = read.value as { head?: { repo?: { full_name?: string } }; base?: { repo?: { full_name?: string } } }
    const merge = pullRequestToMerge(pull, null, target.pr.number)
    const repo = target.repo.slice(6)
    if (!merge || merge.blocker === 'closed' || merge.blocker === 'draft' || (!merge.behind && merge.blocker !== 'conflicts') || merge.autoMerge || merge.branch !== target.branch ||
      merge.head !== head || merge.base !== base || pull.base?.repo?.full_name?.toLowerCase() !== repo ||
      pull.head?.repo?.full_name?.toLowerCase() !== repo) return { ok: false, error: CHANGED }
    const { updateCheckout } = await import('./changePublish')
    return await updateCheckout(folder, repo, target.branch, head, base, stand ? stand.origin ?? '' : undefined)
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  } finally {
    changing.delete(root)
  }
}

type MergeTarget = NonNullable<Awaited<ReturnType<typeof shownPullRequest>>>

/** Do not offer deletion when rules might prevent it, or the branch has already moved. */
async function unprotected(target: MergeTarget, head: string): Promise<boolean> {
  const read = await ghRead(target.root, `${target.repo}/branches/${encodeURIComponent(target.branch)}`).catch(() => null)
  const info = read?.ok ? read.value as { protected?: boolean; commit?: { sha?: string } } | null : null
  return info?.protected === false && info.commit?.sha === head
}

/** Deleting a branch can close a pull request stacked on it or one aimed at another base. */
async function otherPulls(target: MergeTarget) {
  const unknown = {
    before: 'The branch will be kept because Oyakata could not check for other open pull requests.',
    after: 'Merged. The branch was kept because Oyakata could not check for other open pull requests.',
  }
  const used = {
    before: 'The branch will be kept because another open pull request uses it.',
    after: 'Merged. The branch was kept because another open pull request uses it.',
  }
  const read = async (filter: string) => {
    const reply = await ghRead(target.root, target.repo + '/pulls?state=open&' + filter).catch(() => null)
    return reply?.ok && Array.isArray(reply.value) ? reply.value : null
  }
  // One base match is enough. The head query can also return the pull request being merged.
  const owner = target.repo.split('/')[1]
  const [bases, heads] = await Promise.all([
    read('base=' + encodeURIComponent(target.branch) + '&per_page=1'),
    read('head=' + encodeURIComponent(owner + ':' + target.branch) + '&per_page=2'),
  ])
  if (bases?.length || heads?.some((pr) => Number.isSafeInteger(pr?.number) && pr.number !== target.pr.number)) return used
  if (!bases || !heads || heads.length > 1 || heads.some((pr) => pr?.number !== target.pr.number)) return unknown
}

const BRANCH_KEPT = 'Merged. The branch was kept because its details or permissions could not be confirmed.'
const CHECK_BRANCH = 'Merged. GitHub did not confirm deletion. Check the branch on GitHub.'

/** A failed deletion must never look like a failed merge. Only a directly confirmed merge gets here. */
async function removeAfterMerge(target: MergeTarget, head: string, token: string | undefined, stand?: LandFixture): Promise<string | undefined> {
  try {
    const read = async (resource: string) => {
      const result = await ghRead(target.root, resource)
      return result.ok ? result.value : null
    }
    const [pull, settings] = stand ? [{ ...stand.pull as object, merged: true }, stand.repo] :
      await Promise.all([read(target.pull), read(target.repo)])
    const repo = target.repo.slice(6)
    if ((pull as { merged?: unknown } | null)?.merged !== true ||
      !canDeleteMergedBranch(pull, settings, repo, target.pr.number, target.branch, head)) return BRANCH_KEPT
    if (stand) {
      appendFileSync(landFixturePath() + '.writes', JSON.stringify({ deleteBranch: target.branch, repo, head }) + '\n')
      return
    }
    if (!token || !await unprotected(target, head)) return BRANCH_KEPT
    const notice = await otherPulls(target)
    if (notice) return notice.after
    if (!await deleteGitHubBranch(repo, target.branch, head, token)) return CHECK_BRANCH
  } catch {
    return CHECK_BRANCH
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
 * `login`: only as this account.
 */
export async function autoMergePullRequest(root: unknown, branch: unknown, confirmedUrl: unknown, method: unknown, head: unknown, login: unknown): Promise<PullRequestStateReply> {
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
    const as = await credentialOf(target.root, target.pr.number, stand, login, ACCOUNT_CHANGED)
    if (!as.ok) return as
    // Named by GitHub's id for it, read again now: the one in the dialog could be another's.
    const pull = stand ? { ok: true as const, value: stand.pull } : await ghRead(target.root, target.pull)
    if (!pull.ok) return pull
    const now = pullRequestToMerge(pull.value, null, target.pr.number)
    if (!now?.node) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    if (on && now.head !== head) return { ok: false, why: 'moved', error: AUTO_MERGE_REFUSED.moved }
    let refused: AutoMergeRefusal | undefined
    let answer: unknown
    if (stand) {
      appendFileSync(landFixturePath() + '.writes', JSON.stringify({ autoMerge: target.pull, method, head }) + '\n')
      refused = on ? stand.refuseAuto : undefined
      answer = { data: { x: { pullRequest: { autoMergeRequest: on ? { mergeMethod: String(method).toUpperCase() } : null } } } }
    } else {
      const variables = on ? { id: now.node, method: String(method).toUpperCase(), head } : { id: now.node }
      const sent = await gh(target.root, ['api', '--hostname', 'github.com', 'graphql', '--input', '-'],
        64 * 1024, false, { token: as.token, input: JSON.stringify({ query: on ? AUTO_MERGE_ON : AUTO_MERGE_OFF, variables }) })
      if (sent.failed) {
        // GitHub answers in words (gh shows them, and prints the answer's errors): the refusals a person can act on.
        const said = `${sent.err}\n${sent.out}`
        refused = /auto[- ]?merge (?:is )?not allowed|auto[- ]?merge is disabled/i.test(said) ? 'not-allowed'
          : /clean status/i.test(said) ? 'clean'
          : /head (?:oid|sha|ref)|expected.*head/i.test(said) ? 'moved'
          : /GraphQL|"errors"/.test(said) ? 'not-ready' : undefined
        if (!refused && !noAnswer(sent)) return { ok: false, error: GITHUB_READ_MESSAGES[sent.kind] }
        if (!refused) {
          await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS))
          const now = await pullNow(target.root, target.pull)
          if (now?.merged) {
            const pullRequest: PullRequest = { ...target.pr, state: 'merged' }
            pullRequestChanged(target.root, target.branch, pullRequest)
            return { ok: true, pullRequest }
          }
          if (!now || now.autoMerge !== (on ? method : undefined)) {
            return now ? { ok: false, error: 'GitHub did not answer. Oyakata checked, and auto-merge has not changed. Try again.' }
              : { ok: false, why: 'unknown', error: 'GitHub did not answer, so it is not known whether auto-merge changed. Look at GitHub before you try again.' }
          }
          answer = { data: { x: { pullRequest: { autoMergeRequest: now.autoMerge ? { mergeMethod: now.autoMerge } : null } } } }
        }
      } else {
        answer = JSON.parse(sent.out)
      }
    }
    if (refused) return { ok: false, ...(refused === 'moved' ? { why: 'moved' as const } : {}), error: AUTO_MERGE_REFUSED[refused] }
    const data = (answer as { data?: Record<string, { pullRequest?: { autoMergeRequest?: { mergeMethod?: unknown } | null } } | null> } | null)?.data
    const result = data && Object.values(data)[0]?.pullRequest
    if (!result) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    const set = mergeMethodOf(result.autoMergeRequest?.mergeMethod)
    if (on ? set !== method : set !== undefined) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    const { autoMerge: _was, ...rest } = target.pr
    const pullRequest: PullRequest = set ? { ...rest, autoMerge: set } : rest
    pullRequestChanged(target.root, target.branch, pullRequest)
    return { ok: true, pullRequest }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  } finally {
    changing.delete(root)
  }
}

const READY = `mutation($id: ID!) {
  markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } }
}`

/** Marks the branch's pull request, a draft, ready for review. Only for the one that was shown, while it is open. `login`: only as this account. */
export async function readyPullRequest(root: unknown, branch: unknown, confirmedUrl: unknown, login: unknown): Promise<PullRequestStateReply> {
  if (typeof root !== 'string') return { ok: false, error: 'There is no such pull request.' }
  if (changing.has(root)) return { ok: false, error: 'A pull request is already being updated.' }
  changing.add(root)
  try {
    const target = await shownPullRequest(root, branch, confirmedUrl)
    if (!target || (target.pr.state !== 'open' && target.pr.state !== 'draft')) return { ok: false, error: CHANGED }
    const stand = landFixture()
    const read = async () => {
      const pull = stand ? { ok: true as const, value: stand.pull } : await ghRead(target.root, target.pull)
      return pull.ok ? { ok: true as const, now: pullRequestToMerge(pull.value, null, target.pr.number) } : pull
    }
    const before = await read()
    if (!before.ok) return before
    if (before.now?.blocker === 'closed') return { ok: false, error: CHANGED }
    if (!before.now?.node) return { ok: false, error: GITHUB_READ_MESSAGES.failed }
    // Made ready elsewhere meanwhile, there is nothing left to ask for.
    if (before.now.blocker === 'draft') {
      const as = await credentialOf(target.root, target.pr.number, stand, login, 'The GitHub account changed. Reopen this action and try again.')
      if (!as.ok) return as
      if (stand) appendFileSync(landFixturePath() + '.writes', JSON.stringify({ ready: target.pull }) + '\n')
      else {
        const sent = await gh(target.root, ['api', '--hostname', 'github.com', 'graphql', '--input', '-'],
          64 * 1024, false, { token: as.token, input: JSON.stringify({ query: READY, variables: { id: before.now.node } }) })
        if (sent.failed) {
          if (!noAnswer(sent)) return { ok: false, error: GITHUB_READ_MESSAGES[sent.kind] }
          // With no answer it may be ready all the same.
          await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS))
          const after = await read()
          if (!after.ok || !after.now) return { ok: false, why: 'unknown', error: 'GitHub did not answer, so it is not known whether the pull request is ready for review. Look at GitHub before you try again.' }
          // Closed or merged by someone else meanwhile: not open, whatever became of the request.
          if (after.now.blocker === 'closed') return { ok: false, error: CHANGED }
          if (after.now.blocker === 'draft') return { ok: false, error: 'GitHub did not answer. Oyakata checked, and the pull request is still a draft. Try again.' }
        }
      }
    }
    const pullRequest: PullRequest = { ...target.pr, state: 'open' }
    pullRequestChanged(target.root, target.branch, pullRequest)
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

/** Asks these people to review the branch's pull request, as the account `login`. Who is asked now, as GitHub answers. */
export async function requestPullRequestReviewers(root: unknown, branch: unknown, confirmedUrl: unknown, logins: unknown, login: unknown):
  Promise<{ ok: true; requested: string[] } | { ok: false; error: string }> {
  if (!Array.isArray(logins) || !logins.length || logins.length > MOST_REVIEWERS || !logins.every(isGitHubLogin)) {
    return { ok: false, error: 'Enter the GitHub user names to ask.' }
  }
  try {
    const target = await shownPullRequest(root, branch, confirmedUrl)
    if (!target || (target.pr.state !== 'open' && target.pr.state !== 'draft')) return { ok: false, error: CHANGED }
    const stand = landFixture()
    const as = await credentialOf(target.root, target.pr.number, stand, login, 'The GitHub account changed. Reopen this action and try again.')
    if (!as.ok) return as
    let answer: unknown
    if (stand) {
      appendFileSync(landFixturePath() + '.writes', JSON.stringify({ reviewers: target.pull, logins }) + '\n')
      const before = (stand.requested as { users?: unknown[] } | undefined)?.users ?? []
      answer = { requested_reviewers: [...before, ...logins.map((login) => ({ login }))] }
    } else {
      const sent = await gh(target.root, ['api', '--hostname', 'github.com', '--method', 'POST', `${target.pull}/requested_reviewers`, '--input', '-'],
        1024 * 1024, false, { token: as.token, input: JSON.stringify({ reviewers: logins }) })
      // 422: someone named cannot review it (not a collaborator, or its author).
      if (sent.failed) return { ok: false, error: /HTTP 422/.test(sent.err) ? 'GitHub could not ask them: each must be able to see the repository, and not be its author.' : GITHUB_READ_MESSAGES[sent.kind] }
      answer = JSON.parse(sent.out)
    }
    return { ok: true, requested: reviewerChoices({ users: (answer as { requested_reviewers?: unknown } | null)?.requested_reviewers }, [], '').requested }
  } catch {
    return { ok: false, error: GITHUB_READ_MESSAGES.failed }
  }
}
