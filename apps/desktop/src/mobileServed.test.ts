// What Tailscale serves of the phone's page lasts only while the page is open.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initMobile, servedPortIn, startMobile, stopMobile, tailscaleServe, tailscaleState, unserveMobile } from './main/mobile.ts'

const freePort = () =>
  new Promise<number>((done) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number }
      s.close(() => done(port))
    })
  })

function setUp(t: { after: (f: () => void) => void }, serveMs = 0): string {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-served-'))
  initMobile({
    userData: dir,
    pageDir: dir,
    onDevices: () => {},
    snapshot: () => ({ sessions: [], language: 'en', start: { folders: [], agents: [] } }),
    testTailscale: { installed: true, running: true, host: 'pc.example.ts.net', httpsReady: true },
    testServeMs: serveMs,
  })
  t.after(() => {
    stopMobile()
    rmSync(dir, { recursive: true, force: true })
  })
  return dir
}

const served = async () => (await tailscaleState()).url ?? null

test('closing the page undoes the serve, and opening it serves it again', async (t) => {
  setUp(t)
  const port = await freePort()
  await startMobile(port)
  assert.equal((await tailscaleServe(true)).ok, true)
  assert.equal(await served(), 'https://pc.example.ts.net/')

  stopMobile()
  await unserveMobile()
  await startMobile(port)
  assert.equal(await served(), 'https://pc.example.ts.net/', 'served again as the page opens')

  assert.equal((await tailscaleServe(false)).ok, true)
  stopMobile()
  await unserveMobile()
  await startMobile(port)
  assert.equal(await served(), null, 'turned off by the person, it stays off')
})

test('another program on the port: the page does not open, and the serve is undone', async (t) => {
  setUp(t)
  const port = await freePort()
  await startMobile(port)
  assert.equal((await tailscaleServe(true)).ok, true)
  stopMobile()

  const other: Server = createServer((_req, res) => res.end('not the app'))
  await new Promise<void>((done) => other.listen(port, '127.0.0.1', done))
  t.after(() => other.close())
  const status = await startMobile(port)
  assert.equal(status.open, false)
  assert.equal(await served(), null)
  other.close()
  await new Promise((done) => setTimeout(done, 50))
  // Once the port is free again, the page opens and is served again, as it was wanted.
  await startMobile(port)
  assert.equal(await served(), 'https://pc.example.ts.net/')
})

test('quitting with the page never opened undoes nothing', () => {
  assert.equal(unserveMobile(0), null)
})

test('only a serve that goes to the page is undone, not one set up for something else', () => {
  const status = JSON.stringify({
    TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true } },
    Web: {
      'pc.example.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } },
      'pc.example.ts.net:8443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:7832' } } },
    },
  })
  assert.equal(servedPortIn(status, 7832), 8443)
  assert.equal(servedPortIn(status, 7833), null)
  assert.equal(servedPortIn(JSON.stringify({ Web: { 'pc.example.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:78320' } } } } }), 7832), null)
  assert.equal(servedPortIn('not json', 7832), null)
})

test('a serve that ends after the page closed, or after it was turned off, is undone', async (t) => {
  const dir = setUp(t, 300)
  const port = await freePort()
  await startMobile(port)
  // Turned off while it was being served: off it stays.
  const serving = tailscaleServe(true)
  assert.equal((await tailscaleServe(false)).ok, true)
  await serving
  assert.equal(await served(), null)

  // The page closed while it was being served: nothing of it is left served. (Not wanted any more
  // either, here, so that opening the page again shows what was left.)
  const again = tailscaleServe(true)
  stopMobile()
  await unserveMobile()
  await again
  rmSync(join(dir, 'mobile-served.json'), { force: true })
  await startMobile(port)
  assert.equal(await served(), null)

  // Closed and opened again at once: the serve that ends late is the page's again, and stays.
  const late = tailscaleServe(true)
  stopMobile()
  await unserveMobile()
  await startMobile(port)
  await late
  assert.equal(await served(), 'https://pc.example.ts.net/')
})
