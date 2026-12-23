// What a machine says of its checkout is taken for a pull request only when it is what git could
// have said (src/main/farPullRequest.ts). The machine and GitHub are stand-ins.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

const told = globalThis as { fromThere?: unknown }
loadAsBuilt({
  electron: 'export const app = {}',
  './changePublish': "export const failed = (error) => ({ ok: false, error }); export const stale = () => failed('stale'); export const BAD_DRAFT = failed('draft'); export const pullRequestDraftOf = (draft) => draft",
  './farFolder': 'export const askFar = async () => ({ ok: true, value: globalThis.fromThere })',
  './pullRequests': 'export const prepareGitHubPullRequest = async (...asked) => ({ ok: true, asked }); export const createGitHubPullRequest = prepareGitHubPullRequest',
})
const { previewFarPullRequest, publishFarPullRequest } = await import('./main/farPullRequest.ts')

const place = 'ssh://box/work/app'
const head = 'a'.repeat(40)

test('a branch of another machine is asked GitHub about only by a name git lets one have', async () => {
  for (const branch of ['fix/login', '直し', 'fix#12']) {
    told.fromThere = { repository: 'example/app', branch, head }
    assert.deepEqual(await previewFarPullRequest(place, 'r'), { ok: true, asked: [place, 'example/app', branch, head] })
  }
  for (const branch of ['', '../../user', 'a..b', 'a?b', 'a b', ' fix', '-R', 'a\u0000', 'a//b', '/a', 'a/', 7]) {
    told.fromThere = { repository: 'example/app', branch, head }
    assert.deepEqual(await previewFarPullRequest(place, 'r'), { ok: false, error: 'stale' }, String(branch))
    assert.deepEqual(await publishFarPullRequest(place, 'r', { title: 't' }), { ok: false, error: 'stale' }, String(branch))
  }
})
