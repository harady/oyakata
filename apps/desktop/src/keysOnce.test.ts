// A card's answer typed from a phone, step by step with an ID for each: a step sent again after its
// answer was lost is typed only once, and the card goes on from where the keys stopped.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initMobile, newPairing, startMobile, stopMobile, type MobileHooks } from './main/mobile.ts'
import { nextTry, newKeyId, type KeysTried } from './renderer/src/keysOnce.ts'

const steps = [{ raw: '2' }, { raw: '1' }]
const ids = () => {
  let n = 0
  return () => `${++n}`.padStart(32, '0')
}

test('the first try of an answer has a new ID for each step', () => {
  assert.deepEqual(nextTry(undefined, steps, 5, ids()), { from: 0, ids: ['1'.padStart(32, '0'), '2'.padStart(32, '0')], at: 5 })
  assert.match(newKeyId(), /^[a-f0-9]{32}$/)
})

test('the same answer again goes on from the step that was lost, with the same IDs', () => {
  const tried: KeysTried = { steps: JSON.stringify(steps), ids: ['a', 'b'], taken: 1, at: 5 }
  assert.deepEqual(nextTry(tried, [{ raw: '2' }, { raw: '1' }], 9, ids()), { from: 1, ids: ['a', 'b'], at: 5 })
  assert.deepEqual(nextTry({ ...tried, taken: 0 }, steps, 9, ids()), { from: 0, ids: ['a', 'b'], at: 5 })
})

test('another answer: not once a step was taken, and only after asking when none was known to be', () => {
  const tried: KeysTried = { steps: JSON.stringify(steps), ids: ['a', 'b'], taken: 1, at: 5 }
  assert.equal(nextTry(tried, [{ raw: '1' }, { raw: '1' }], 9, ids()), 'moved')
  assert.equal(nextTry({ ...tried, taken: 0 }, [{ raw: '1' }, { raw: '1' }], 9, ids()), 'ask')
})

test('the computer types a step of keys sent twice with one ID once, and says so both times', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-keys-once-'))
  const typed: unknown[] = []
  initMobile({
    userData: dir,
    pageDir: dir,
    onDevices: () => {},
    snapshot: () => ({ sessions: [], language: 'en', start: { folders: [], agents: [] } }),
    hooks: {
      act: async (_id: string, act: unknown) => {
        typed.push(act)
        return true
      },
    } as unknown as MobileHooks,
    testTailscale: { installed: false },
  })
  const { port } = await startMobile(0)
  t.after(() => {
    stopMobile()
    rmSync(dir, { recursive: true, force: true })
  })
  const paired = (await (await fetch(`http://127.0.0.1:${port}/api/pair`, { method: 'POST', body: JSON.stringify({ code: newPairing()!.code, name: 'Test phone' }) })).json()) as { token: string }
  const ask = async (path: string, body: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { authorization: `Bearer ${paired.token}` }, body: JSON.stringify(body) })
    return { status: res.status, json: res.ok ? ((await res.json()) as Record<string, unknown>) : null }
  }
  const id = newKeyId()
  const keys = { kind: 'keys', steps: [{ raw: '2' }] }
  assert.deepEqual((await ask('/api/act', { session: 's_a', act: keys, id })).json, { ok: true })
  assert.deepEqual((await ask('/api/act', { session: 's_a', act: keys, id })).json, { ok: true })
  assert.equal(typed.length, 1)
  assert.deepEqual((await ask('/api/message-settle', { session: 's_a', id, ago: 1000 })).json, { outcome: 'sent' })
  // Without an ID, as from a page of before: typed as it comes.
  assert.deepEqual((await ask('/api/act', { session: 's_a', act: keys })).json, { ok: true })
  assert.equal(typed.length, 2)
  // Only a message and keys carry one.
  assert.equal((await ask('/api/act', { session: 's_a', act: { kind: 'escape' }, id: newKeyId() })).status, 400)
})
