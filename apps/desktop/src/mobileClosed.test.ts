// The phone's page closed: what was still on its way is not acted on, and no connection stays.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { Agent, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initMobile, mobileDevices, newPairing, startMobile, stopMobile, type MobileHooks } from './main/mobile.ts'

test('a closed page answers nothing, on a connection from before too', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-closed-'))
  const acts: string[] = []
  initMobile({
    userData: dir,
    pageDir: dir,
    onDevices: () => {},
    snapshot: () => ({ sessions: [], language: 'en', start: { folders: [], agents: [] } }),
    hooks: { act: async (id: string) => (acts.push(id), true) } as unknown as MobileHooks,
    testTailscale: { installed: false },
  })
  let { port } = await startMobile(0)
  const agent = new Agent({ keepAlive: true, maxSockets: 1 })
  t.after(() => {
    agent.destroy()
    stopMobile()
    rmSync(dir, { recursive: true, force: true })
  })

  /** The status of what is asked, or null when the connection ended. `meanwhile` runs while half of it is on its way. */
  const ask = (path: string, body: unknown, token: string, meanwhile: () => unknown = () => {}) =>
    new Promise<{ status: number; body: string } | null>((done) => {
      const text = JSON.stringify(body)
      const req = request({ host: '127.0.0.1', port, agent, path, method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-length': text.length } }, (res) => {
        let said = ''
        res.on('data', (piece) => (said += piece))
        res.on('end', () => done({ status: res.statusCode!, body: said }))
        res.on('error', () => done(null))
      })
      req.on('error', () => done(null))
      req.write(text.slice(0, 5))
      setTimeout(async () => {
        await meanwhile()
        req.end(text.slice(5))
      }, 200)
    })
  const escape = (session: string) => ({ session, act: { kind: 'escape' } })
  const again = async () => {
    stopMobile()
    await startMobile(port)
  }

  const paired = await ask('/api/pair', { code: newPairing()!.code, name: 'Test phone' }, '')
  const { token } = JSON.parse(paired!.body) as { token: string }
  assert.equal((await ask('/api/act', escape('s_open'), token))?.status, 200)

  assert.equal(await ask('/api/act', escape('s_closed'), token, stopMobile), null)
  port = (await startMobile(0)).port
  assert.equal(await ask('/api/act', escape('s_opened_again'), token, again), null)
  assert.deepEqual(acts, ['s_open'])

  // A code shown before it was closed pairs nothing, and one shown since is not for what came before.
  assert.equal(await ask('/api/pair', { code: newPairing()!.code, name: 'Late' }, '', stopMobile), null)
  port = (await startMobile(0)).port
  assert.equal(mobileDevices().length, 1)

  // Open again, the phone goes on as before.
  assert.equal((await ask('/api/act', escape('s_after'), token))?.status, 200)
  assert.deepEqual(acts, ['s_open', 's_after'])
})
