// What a phone asks for that takes a while (the answer to an item's question, a new session), with the
// connection lost before it is told what became of it: it asks the same again, and it is done once.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initMobile, newPairing, startMobile, stopMobile, type MobileHooks } from './main/mobile.ts'
import { DONE_REMEMBERED, PhoneDoneOnce } from './main/phoneDoneOnce.ts'
import { ASK_AGAIN_MS, askAgain } from './renderer/src/mobile/askAgain.ts'

const GONE = { ok: false as const, error: 'This question was answered or taken back already.' }

test('it is done once, and what became of it is told each time', async () => {
  const once = new PhoneDoneOnce()
  let done = 0
  let finish = (_sent: boolean) => {}
  const how = () => (done++, new Promise<{ ok: true; sent: boolean }>((r) => (finish = (sent) => r({ ok: true, sent }))))
  const first = once.do('phone', 'a', how)
  const again = once.do('phone', 'a', how)
  finish(false)
  assert.deepEqual(await Promise.all([first, again]), [{ ok: true, sent: false }, { ok: true, sent: false }])
  assert.deepEqual(await once.do('phone', 'a', how), { ok: true, sent: false })
  assert.equal(done, 1)
  // Something else, and the same from another phone, are done.
  assert.deepEqual(await once.do('phone', 'b', async () => GONE), GONE)
  assert.deepEqual(await once.do('other phone', 'a', async () => GONE), GONE)
})

test('what was not done, or failed, can be asked for again', async () => {
  const once = new PhoneDoneOnce()
  assert.deepEqual(await once.do('phone', 'a', async () => GONE), GONE)
  await assert.rejects(once.do('phone', 'a', async () => { throw new Error('no') }))
  assert.deepEqual(await once.do('phone', 'a', async () => ({ ok: true })), { ok: true })
})

test('only the latest are remembered, and none of a phone removed', async () => {
  const once = new PhoneDoneOnce()
  let done = 0
  const how = async () => (done++, { ok: true })
  for (let n = 0; n <= DONE_REMEMBERED; n++) await once.do('phone', String(n), how)
  done = 0
  await once.do('phone', String(DONE_REMEMBERED), how)
  assert.equal(done, 0)
  await once.do('phone', '0', how)
  assert.equal(done, 1)
  once.removed('phone')
  await once.do('phone', '0', how)
  assert.equal(done, 2)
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

test('leaving a draft during the wait stops even the last retry', async () => {
  for (const stopAt of [1, ASK_AGAIN_MS.length]) {
    const draft = new AbortController()
    let attempts = 0
    const wait = async () => { if (attempts === stopAt) draft.abort() }
    assert.equal(await askAgain<string>(async () => (attempts++, 'lost'), wait, draft.signal), 'lost')
    assert.equal(attempts, stopAt)
  }
})

test('over the connection: cut while the answer goes, the same one asked again is told it went', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-item-answers-'))
  let asked: number | undefined = 100
  let given = 0
  let finish = () => {}
  let started = 0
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
      startSession: async () => ({ ok: true, sessionId: `s_${++started}` }),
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
  // A new session: the same start asked again is the one there is; another, and one from an older page, is one more.
  const start = async (more = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/new`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ vendor: 'claude', folder: '/work', prompt: 'Hello', ...more }) })
    return res.ok ? ((await res.json()) as { sessionId?: string }).sessionId : res.status
  }
  const [a, b] = ['a'.repeat(32), 'b'.repeat(32)]
  assert.deepEqual([await start({ once: a }), await start({ once: a }), await start({ once: b }), await start(), await start()], ['s_1', 's_1', 's_2', 's_3', 's_4'])
  assert.equal(await start({ once: 'x' }), 400)
})
