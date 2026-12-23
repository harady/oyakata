// Whether a pull request is asked about before a worktree is made on it (see worktreeTrust.ts).

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PullRequestToWorkOn } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt({ './appState': 'export const appState = () => null' })
const { pullRequestNeedsTrust } = await import('./main/worktreeTrust.ts')

const url = 'https://github.com/example/app/pull/8'
const pr = (fork: boolean): PullRequestToWorkOn => ({ number: 8, title: 'A change', state: 'open', url, branch: 'main', fork, repo: 'example/app', author: 'cal' })

test('one from a fork is asked about, until the person trusts that very one', () => {
  delete process.env.OYAKATA_TRUST_ALL_FOLDERS
  assert.deepEqual(pullRequestNeedsTrust(pr(true), undefined)?.trustPullRequest, { number: 8, title: 'A change', url, author: 'cal' })
  assert.ok(pullRequestNeedsTrust(pr(true), 'https://github.com/example/app/pull/9'))
  assert.ok(pullRequestNeedsTrust(pr(true), true))
  assert.equal(pullRequestNeedsTrust(pr(true), url), null)
})

test('one from a branch of the repository is as trusted as the repository', () => {
  assert.equal(pullRequestNeedsTrust(pr(false), undefined), null)
})
