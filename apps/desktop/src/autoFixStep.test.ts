import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lookAtPullRequest, type AutoFixLook, type AutoFixMemory } from './renderer/src/autoFixStep.ts'

const pr = { number: 7, title: 't', url: 'https://example.test/pull/7', state: 'open' } as AutoFixLook['pr']
const failing = [{ name: 'build', state: 'fail', link: 'https://example.test/run/1' }] as unknown as AutoFixLook['checks']
const comment = (id: number, author = 'reviewer') => ({ id, path: 'a.ts', line: 1, body: `fix ${id}`, author, association: 'OWNER' })

function setup(over: Partial<AutoFixLook> & { comments?: () => ReturnType<typeof comment>[] } = {}) {
  const sent: string[] = []
  const mem: AutoFixMemory = { sent: 0, failures: new Set(), seen: null }
  const look: AutoFixLook = {
    pr,
    checks: undefined,
    idle: () => true,
    fixChecksText: async () => ({ ok: true, text: 'checks failed' }),
    reviewComments: async () => ({ ok: true, comments: (over.comments ?? (() => []))() }),
    reviewActor: async () => ({ ok: true, login: 'me' }),
    send: async (text) => { sent.push(text); return true },
    ...over,
  }
  return { mem, look, sent }
}

test('a check failing when it is turned on does not make the comments there already new at the next look', async () => {
  let comments = [comment(1)]
  const { mem, look, sent } = setup({ checks: failing, comments: () => comments })
  await lookAtPullRequest(mem, look)
  assert.deepEqual(sent, ['checks failed'])
  assert.deepEqual([...(mem.seen ?? [])], [1])
  // A comment that came while the first look was away is new; the one already there is not.
  comments = [comment(1), comment(2)]
  await lookAtPullRequest(mem, look)
  assert.equal(sent.length, 2)
  assert.ok(sent[1]?.includes('fix 2') && !sent[1]?.includes('fix 1'))
})

test('the comments there are at the first look are taken as seen and not sent', async () => {
  const { mem, look, sent } = setup({ comments: () => [comment(1)] })
  await lookAtPullRequest(mem, look)
  await lookAtPullRequest(mem, look)
  assert.deepEqual(sent, [])
})

test('a comment from the account itself is not answered, and nothing is sent over the limit', async () => {
  let comments: ReturnType<typeof comment>[] = []
  const { mem, look, sent } = setup({ comments: () => comments })
  await lookAtPullRequest(mem, look)
  comments = [comment(3, 'me')]
  await lookAtPullRequest(mem, look)
  assert.deepEqual(sent, [])
  mem.sent = 5
  comments = [comment(4)]
  await lookAtPullRequest(mem, look)
  assert.deepEqual(sent, [])
})

test('a busy agent is left alone and the comment is answered when it waits', async () => {
  let idle = false
  let comments: ReturnType<typeof comment>[] = []
  const { mem, look, sent } = setup({ idle: () => idle, comments: () => comments })
  await lookAtPullRequest(mem, look)
  comments = [comment(5)]
  await lookAtPullRequest(mem, look)
  assert.deepEqual(sent, [])
  idle = true
  await lookAtPullRequest(mem, look)
  assert.equal(sent.length, 1)
})
