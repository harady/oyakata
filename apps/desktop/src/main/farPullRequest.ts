// Making a pull request of a branch on another machine. It is made by the gh of this computer, as the
// person signed in here, from what that machine says of its checkout: the repository of its origin,
// the branch and its commit. The person is shown the repository and the branch and it is made of no
// other, and
// GitHub itself must have that branch at that commit.

import { cleanStartingPoint } from '@oyakata/core'
import { BAD_DRAFT, failed, pullRequestDraftOf, stale, type PullRequestFrom } from './changePublish'
import { askFar } from './farFolder'
import { asGithubName } from './githubName'
import { createGitHubPullRequest, prepareGitHubPullRequest } from './pullRequests'
import type { PublishResult, PullRequestDraftResult } from '../shared/api'

/** Folders one is being made of: pressed twice, it is made once. */
const making = new Set<string>()

async function fromThere(folder: string, revision: unknown): Promise<PullRequestFrom | { ok: false; error: string }> {
  const answer = await askFar<PullRequestFrom | null>(folder, 'changes:pull-request-from', (path) => [path, revision])
  if (!answer.ok) return failed(answer.why === 'apart' ? 'That machine is not connected.' : 'The Git operation failed.')
  const { repository, branch, head } = answer.value ?? {}
  const name = asGithubName(repository)
  if (!name || typeof branch !== 'string' || cleanStartingPoint(branch) !== branch || typeof head !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head)) return stale()
  return { repository: name, branch, head }
}

export async function previewFarPullRequest(folder: string, revision: unknown): Promise<PullRequestDraftResult> {
  const from = await fromThere(folder, revision)
  return 'error' in from ? from : prepareGitHubPullRequest(folder, from.repository, from.branch, from.head)
}

export async function publishFarPullRequest(folder: string, revision: unknown, draft: unknown): Promise<PublishResult> {
  const input = pullRequestDraftOf(draft)
  if (!input) return BAD_DRAFT
  if (making.has(folder)) return failed('A Git operation is already running here.')
  making.add(folder)
  try {
    const from = await fromThere(folder, revision)
    if ('error' in from) return from
    if (from.branch !== input.branch || from.head !== input.head) return stale()
    return await createGitHubPullRequest(folder, from.repository, from.branch, from.head, input)
  } finally {
    making.delete(folder)
  }
}
