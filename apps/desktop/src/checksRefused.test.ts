import assert from 'node:assert/strict'
import test from 'node:test'
import { gitHubReadError, parseProjectPullRequests, PROJECT_PULL_REQUEST_FIELDS, type GitHubReadError } from '@oyakata/core'
import { askWithChecks } from './main/checksRefused.ts'

const refused = 'GraphQL: Resource not accessible by personal access token (repository.pullRequests.nodes.0.statusCheckRollup.nodes.0.commit.statusCheckRollup.contexts.nodes.0)'
interface Said { out: string; failed: boolean; kind?: GitHubReadError }
const failed = (err: string): Said => ({ out: '', failed: true, kind: gitHubReadError(err, 1) })

test('a token that may not read check runs still gets the list of pull requests', async () => {
  const asked: string[] = []
  const row = { number: 7, title: 'Keys', url: 'https://github.com/o/web/pull/7', isDraft: false, author: { login: 'me' }, headRefName: 'keys', baseRefName: 'main', isCrossRepository: false, updatedAt: '2026-01-02T03:04:05Z', reviewDecision: 'APPROVED', reviewRequests: [] }
  const said = await askWithChecks(PROJECT_PULL_REQUEST_FIELDS, async (fields): Promise<Said> => {
    asked.push(fields)
    return fields.includes('statusCheckRollup') ? failed(refused) : { out: JSON.stringify([row]), failed: false }
  })
  assert.equal(asked.length, 2)
  assert.equal(asked[1], PROJECT_PULL_REQUEST_FIELDS.replace(',statusCheckRollup', ''))
  const [pull] = parseProjectPullRequests(said.out, 'me')
  assert.equal(pull?.title, 'Keys')
  assert.equal(pull?.review, 'approved')
  assert.equal(pull?.checks, null)
})

test('it asks once when the answer comes, and when the failure is another', async () => {
  for (const answer of [{ out: '[]', failed: false }, failed('error connecting to api.github.com'), failed('API rate limit exceeded')]) {
    let times = 0
    assert.equal(await askWithChecks('number,statusCheckRollup', async () => (times++, answer)), answer)
    assert.equal(times, 1)
  }
})

test('a repository the token may not read at all is still said to be so', async () => {
  const said = await askWithChecks('number,statusCheckRollup', async () => failed('HTTP 403: Resource not accessible by personal access token'))
  assert.equal(said.kind, 'forbidden')
})
