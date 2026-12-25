import assert from 'node:assert/strict'
import test from 'node:test'
import { followPreviewStart, keepRunningPreviews, noteStartingPreview } from './renderer/src/previewRetry.ts'

const preview = { shellId: 'shell', url: 'http://localhost:1234', startedAt: 0 }
const url = preview.url + '/'

test('only a new preview tab can retry its first refused connection, briefly from launch', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 8000 })
  const loads: string[] = []
  const load = (address: string) => { loads.push(address) }
  noteStartingPreview('new', preview)
  assert.equal(followPreviewStart('ordinary', load), undefined)
  const wait = followPreviewStart('new', load)!
  wait.navigating()
  wait.failed(url, -102)
  t.mock.timers.tick(750)
  assert.deepEqual(loads, [url])
  wait.navigating()
  wait.failed(url, -102)
  t.mock.timers.tick(750)
  wait.navigating()
  wait.failed(url, -102)
  t.mock.timers.tick(1000)
  assert.deepEqual(loads, [url, url])
  noteStartingPreview('late', preview)
  assert.equal(followPreviewStart('late', load), undefined)
})

test('leaving, closing, stopping, redirects and other errors end the wait', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100 })
  const load = () => assert.fail('unexpected retry')
  noteStartingPreview('other', { ...preview, url: 'https://example.org/' })
  assert.equal(followPreviewStart('other', load), undefined)
  for (const action of ['navigation', 'close', 'stopped', 'redirect', 'error', 'form']) {
    noteStartingPreview(action, preview)
    const wait = followPreviewStart(action, load)!
    wait.navigating()
    if (action === 'form') wait.end() // The first document arrived.
    wait.failed(action === 'redirect' ? url + 'other' : url, action === 'error' ? -105 : -102)
    if (action === 'navigation') wait.navigating()
    if (action === 'close') wait.end()
    if (action === 'stopped') keepRunningPreviews([])
    t.mock.timers.tick(800)
  }
})
