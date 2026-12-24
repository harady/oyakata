// The answer to an item's question given on a phone, with the connection lost before it is told
// what became of it: the phone asks the same again, and the computer gives it once.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initMobile, newPairing, startMobile, stopMobile, type MobileHooks } from './main/mobile.ts'
import { ANSWERS_REMEMBERED, PhoneItemAnswers } from './main/phoneItemAnswers.ts'
import { ASK_AGAIN_MS, askAgain } from './renderer/src/mobile/askAgain.ts'

const GONE = { ok: false as const, error: 'This question was answered or taken back already.' }

test('an answer is given once, and what became of it is told each time', async () => {
  const answers = new PhoneItemAnswers()
  let given = 0
  let finish = (_sent: boolean) => {}
  const how = () => (given++, new Promise<{ ok: true; sent: boolean }>((r) => (finish = (sent) => r({ ok: true, sent }))))
  const first = answers.give('phone', 1, 100, { choice: 0 }, how)
  const again = answers.give('phone', 1, 100, { choice: 0 }, how)
  finish(false)
  assert.deepEqual(await Promise.all([first, again]), [{ ok: true, sent: false }, { ok: true, sent: false }])
  assert.deepEqual(await answers.give('phone', 1, 100, { choice: 0 }, how), { ok: true, sent: false })
  assert.equal(given, 1)
  // Another answer, another question of the item and another phone are for the item to take or refuse.
  for (const [phone, at, answer] of [['phone', 100, { choice: 1 }], ['phone', 100, { text: '0' }], ['phone', 200, { choice: 0 }], ['other phone', 100, { choice: 0 }]] as const) {
    assert.deepEqual(await answers.give(phone, 1, at, answer, async () => GONE), GONE)
  }
})

test('one not kept, or that failed, can be given again', async () => {
  const answers = new PhoneItemAnswers()
  assert.deepEqual(await answers.give('phone', 1, 100, { choice: 0 }, async () => GONE), GONE)
  await assert.rejects(answers.give('phone', 1, 100, { choice: 0 }, async () => { throw new Error('no') }))
  assert.deepEqual(await answers.give('phone', 1, 100, { choice: 0 }, async () => ({ ok: true, sent: true })), { ok: true, sent: true })
})

test('only the latest are remembered, and none of a phone removed', async () => {
  const answers = new PhoneItemAnswers()
  let given = 0
  const how = async () => (given++, { ok: true as const, sent: true })
  for (let n = 0; n <= ANSWERS_REMEMBERED; n++) await answers.give('phone', n, 100, { choice: 0 }, how)
  given = 0
  await answers.give('phone', ANSWERS_REMEMBERED, 100, { choice: 0 }, how)
  assert.equal(given, 0)
  await answers.give('phone', 0, 100, { choice: 0 }, how)
  assert.equal(given, 1)
  answers.removed('phone')
  await answers.give('phone', 0, 100, { choice: 0 }, how)
  assert.equal(given, 2)
})

test('the phone asks again while no answer comes, and not for ever', async () => {
  const waits: number[] = []
  const wait = async (ms: number) => void waits.push(ms)
  const said = ['lost', 'lost', 'sent'] as const
  let i = 0
  assert.equal(await askAgain(async () => said[i++]!, wait), 'sent')
  assert.deepEqual(waits, ASK_AGAIN_MS.slice(0, 2))
  let asked = 0
  assert.equal(await askAgain<string>(async () => (asked++, 'lost'), wait), 'lost')
  assert.equal(asked, ASK_AGAIN_MS.length + 1)
})

test('over the connection: cut while the answer goes, the same one asked again is told it went', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-item-answers-'))
  let asked: number | undefined = 100
  let given = 0
  let finish = () => {}
  initMobile({
    userData: dir,
    pageDir: dir,
    onDevices: () => {},
    snapshot: () => ({ sessions: [], language: 'en', start: { folders: [], agents: [] } }),
    hooks: {
      answerItem: async (_n: number, _answer: unknown, at?: number) => {
        if (asked === undefined || (at !== undefined && at !== asked)) return GONE
        asked = undefined
        given++
        await new Promise<void>((r) => (finish = r))
        return { ok: true, sent: true }
      },
    } as unknown as MobileHooks,
    testTailscale: { installed: false },
  })
  const { port } = await startMobile(0)
  t.after(async () => {
    stopMobile()
    await rm(dir, { recursive: true, force: true })
  })
  const { token } = (await (await fetch(`http://127.0.0.1:${port}/api/pair`, { method: 'POST', body: JSON.stringify({ code: newPairing()!.code, name: 'Test phone' }) })).json()) as { token: string }
  const answer = (body: object, signal?: AbortSignal) =>
    fetch(`http://127.0.0.1:${port}/api/item-answer`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ n: 1, answer: { choice: 0 }, ...body }), signal }).then((r) => r.json())
  const cut = new AbortController()
  const lost = answer({ at: 100 }, cut.signal).then(() => 'told', () => 'lost')
  for (const end = Date.now() + 5000; !given && Date.now() < end; ) await new Promise((r) => setTimeout(r, 10))
  cut.abort()
  assert.equal(await lost, 'lost')
  const again = answer({ at: 100 })
  await new Promise((r) => setTimeout(r, 50))
  finish()
  assert.deepEqual(await again, { ok: true, sent: true })
  assert.equal(given, 1)
  assert.deepEqual(await answer({ at: 100, answer: { choice: 1 } }), GONE)
  // A page from before the question's time was sent with it.
  assert.deepEqual(await answer({}), GONE)
})
