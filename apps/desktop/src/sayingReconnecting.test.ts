// When a start on another machine says that the machine is being connected to (sayingReconnecting in
// src/renderer/src/reconnecting.ts): while the connection is waited for, and gone before the start is answered.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt({ './i18n': 'export const t = (text) => text' })
const { sayingReconnecting } = await import('./renderer/src/reconnecting.ts')

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** A start that takes `ms`: what was said, in order with its answer. */
async function said(ms: number, connected: () => Promise<boolean>, fails = false): Promise<string[]> {
  const log: string[] = []
  const start = wait(ms).then(() => {
    if (fails) throw new Error('no route')
  })
  await sayingReconnecting(start, connected, () => {
    log.push('said')
    return () => log.push('gone')
  }, 20).then(() => log.push('started'), () => log.push('failed'))
  await wait(40)
  return log
}

test('it is said while the machine is not connected, and gone before the start is answered', async () => {
  assert.deepEqual(await said(120, async () => false), ['said', 'gone', 'started'])
  assert.deepEqual(await said(120, async () => false, true), ['said', 'gone', 'failed'])
})

test('nothing is said of a machine that is connected, or that is there in a moment', async () => {
  assert.deepEqual(await said(120, async () => true), ['started'])
  assert.deepEqual(await said(0, async () => false), ['started'])
})

test('nothing is said once the start was answered, however late the app says that it is not connected', async () => {
  assert.deepEqual(await said(40, () => wait(60).then(() => false)), ['started'])
})
