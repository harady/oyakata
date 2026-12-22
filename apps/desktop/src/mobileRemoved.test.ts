// A phone removed is out at once, and stays out.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initMobile, mobileDevices, mobileStatus, newPairing, removeMobileDevice, startMobile, stopMobile, type MobileHooks } from './main/mobile.ts'

test('a phone removed stays out', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-removed-'))
  const acts: string[] = []
  const open = () =>
    initMobile({
      userData: dir,
      pageDir: dir,
      onDevices: () => {},
      snapshot: () => ({ sessions: [], language: 'en', start: { folders: [], agents: [] } }),
      hooks: { act: async (id: string) => (acts.push(id), true) } as unknown as MobileHooks,
      testTailscale: { installed: false },
    })
  open()
  const { port } = await startMobile(0)
  t.after(() => {
    stopMobile()
    rmSync(dir, { recursive: true, force: true })
  })
  const pair = async (): Promise<{ token: string; device: string }> => {
    const res = await fetch(`http://127.0.0.1:${port}/api/pair`, { method: 'POST', body: JSON.stringify({ code: newPairing()!.code, name: 'Test phone' }) })
    return (await res.json()) as { token: string; device: string }
  }
  const asked = async (token: string) => (await fetch(`http://127.0.0.1:${port}/api/sessions`, { headers: { authorization: `Bearer ${token}` } })).status

  await t.test('what it was still sending is not acted on', async () => {
    const send = async (session: string, meanwhile: (device: string) => void) => {
      const phone = await pair()
      const body = JSON.stringify({ session, act: { kind: 'escape' } })
      return new Promise<number | undefined>((done, fail) => {
        const req = request({ host: '127.0.0.1', port, path: '/api/act', method: 'POST', headers: { authorization: `Bearer ${phone.token}`, 'content-length': body.length } }, (res) => {
          res.resume()
          done(res.statusCode)
        })
        req.on('error', fail)
        req.write(body.slice(0, 5))
        setTimeout(() => {
          meanwhile(phone.device)
          req.end(body.slice(5))
        }, 200)
      })
    }
    assert.equal(await send('s_kept', () => {}), 200)
    assert.equal(await send('s_removed', removeMobileDevice), 401)
    assert.deepEqual(acts, ['s_kept'])
  })

  await t.test('a removal not saved is said, and saved once it can be', async () => {
    const phone = await pair()
    const inTheWay = join(dir, 'mobile-devices.json.tmp')
    mkdirSync(inTheWay)
    removeMobileDevice(phone.device)
    assert.equal(await asked(phone.token), 401)
    assert.equal(mobileStatus().removalUnsaved, true)
    rmdirSync(inTheWay)
    for (let i = 0; i < 100 && mobileStatus().removalUnsaved; i++) await new Promise((r) => setTimeout(r, 100))
    assert.equal(mobileStatus().removalUnsaved, undefined)
    open()
    assert.ok(!mobileDevices().some((d) => d.id === phone.device))
    assert.equal(await asked(phone.token), 401)
  })

  await t.test('trying again does not hold up the app while the file cannot be replaced', async (t) => {
    const phone = await pair()
    const file = join(dir, 'mobile-devices.json')
    // A folder by the file's name: on Windows replacing it fails as replacing a busy file does.
    rmSync(file)
    mkdirSync(file)
    // What holds up the app is Atomics.wait (see renameSyncInTime): its calls are counted, as a
    // busy machine makes any measure of time come out long.
    const waits = t.mock.method(Atomics, 'wait').mock
    removeMobileDevice(phone.device)
    assert.equal(mobileStatus().removalUnsaved, true)
    // The removal itself waits a little for a busy file, on Windows.
    if (process.platform === 'win32') assert.ok(waits.callCount() > 0)
    waits.resetCalls()
    // The first try cleans up the file it wrote; one that waits for nothing leaves it.
    const written = `${file}.tmp`
    rmSync(written, { force: true })
    for (let i = 0; i < 300 && !existsSync(written) && !waits.callCount(); i++) await new Promise((r) => setTimeout(r, 100))
    assert.equal(waits.callCount(), 0, 'trying again held up the app')
    assert.ok(existsSync(written), 'it was not tried again')
    assert.equal(mobileStatus().removalUnsaved, true)
    rmdirSync(file)
    for (let i = 0; i < 100 && mobileStatus().removalUnsaved; i++) await new Promise((r) => setTimeout(r, 100))
    assert.ok(!(JSON.parse(readFileSync(file, 'utf8')) as { id: string }[]).some((d) => d.id === phone.device))
  })
})
