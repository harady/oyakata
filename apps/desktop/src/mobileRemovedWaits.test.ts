// A phone removed while what it asked waited (a folder on another machine got ready, a page to type
// it, an answer read from far away) does nothing after the wait, and gets no answer.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initMobile, newPairing, removeMobileDevice, startMobile, stopMobile, type MobileHooks } from './main/mobile.ts'

test('a phone removed during the wait: nothing is done after it, and nothing is said back', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-removed-waits-'))
  const done: string[] = []
  let removeNow = () => {}
  const wait = async () => {
    removeNow()
    await new Promise((r) => setTimeout(r, 50))
  }
  initMobile({
    userData: dir,
    pageDir: dir,
    onDevices: () => {},
    snapshot: () => ({ sessions: [], language: 'en', start: { folders: [], agents: [] } }),
    hooks: {
      // As phoneHost.ts does: a wait, then whether the phone is still paired just before it is done.
      act: async (id: string, _act: unknown, stillPaired: () => boolean) => {
        await wait()
        if (!stillPaired()) return false
        done.push(`act ${id}`)
        return true
      },
      startSession: async (_start: unknown, stillPaired: () => boolean) => {
        await wait()
        if (!stillPaired()) return { ok: false, error: 'This phone is not paired any more.' }
        done.push('start')
        return { ok: true, sessionId: 's_new' }
      },
      lastAnswer: async () => {
        await wait()
        return 'the secret answer'
      },
    } as unknown as MobileHooks,
    testTailscale: { installed: false },
  })
  const { port } = await startMobile(0)
  t.after(() => {
    stopMobile()
    rmSync(dir, { recursive: true, force: true })
  })
  const pair = async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/pair`, { method: 'POST', body: JSON.stringify({ code: newPairing()!.code, name: 'Test phone' }) })
    return (await res.json()) as { token: string; device: string }
  }
  const ask = async (removed: boolean, path: string, body?: unknown) => {
    const phone = await pair()
    removeNow = removed ? () => removeMobileDevice(phone.device) : () => {}
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${phone.token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: res.status, text: await res.text() }
  }
  const start = { vendor: 'claude', folder: 'C:/work', prompt: 'hello' }

  assert.equal((await ask(false, '/api/act', { session: 's_kept', act: { kind: 'escape' } })).status, 200)
  assert.equal((await ask(true, '/api/act', { session: 's_removed', act: { kind: 'escape' } })).status, 401)
  const kept = await ask(false, '/api/last?session=s_a')
  assert.ok(kept.text.includes('the secret answer'))
  const gone = await ask(true, '/api/last?session=s_a')
  assert.equal(gone.status, 401)
  assert.ok(!gone.text.includes('the secret answer'))
  const started = await ask(true, '/api/new', start)
  assert.equal(started.status, 401)
  assert.deepEqual(done, ['act s_kept'])
})
