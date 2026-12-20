import assert from 'node:assert/strict'
import { test } from 'node:test'
import { browserIdleDelay, browserPosition, canReleasePage } from './shared/browserMemory.ts'

test('only continuous time out of sight counts, and Off never schedules a check', () => {
  const hour = 3_600_000
  assert.equal(browserIdleDelay(4, null, 8 * hour), null)
  assert.equal(browserIdleDelay(4, hour, 5 * hour - 1), 1)
  assert.equal(browserIdleDelay(4, hour, 5 * hour), 0)
  assert.equal(browserIdleDelay(4, 5 * hour, 6 * hour), 3 * hour)
  assert.equal(browserIdleDelay(1, hour, 6 * hour), 0)
  for (const hours of [0, -1, NaN, Infinity, 25]) assert.equal(browserIdleDelay(hours, 0, 8 * hour), null)
  assert.equal(browserIdleDelay(4, hour, 0), null)
})

const idle = {
  loading: false, playing: false, editing: false, downloading: false,
  agent: false, debugging: false, captured: false, hasHistory: false,
}

test('each activity and each missing answer keeps the page alive', () => {
  const url = 'https://example.org/'
  assert.equal(canReleasePage(url, idle), true)
  for (const key of Object.keys(idle)) {
    assert.equal(canReleasePage(url, { ...idle, [key]: true }), false, key)
    assert.equal(canReleasePage(url, { ...idle, [key]: undefined }), false, key)
  }
  for (const other of ['', 'about:blank', 'file:///report.pdf', 'blob:https://example.org/id']) {
    assert.equal(canReleasePage(other, idle), false)
  }
})

test('an inconclusive document check keeps the tab, and only finite scroll positions survive', () => {
  for (const result of [null, false, {}, { x: 0 }, { x: NaN, y: 1 }, { x: '0', y: 1 }]) {
    assert.equal(browserPosition(result), null)
  }
  assert.deepEqual(browserPosition({ x: -12, y: 4.5, extra: 1 }), { x: -12, y: 4.5 })
})
