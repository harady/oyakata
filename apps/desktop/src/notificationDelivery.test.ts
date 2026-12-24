// What is made of the computer's word on a notification (src/main/notificationDelivery.ts). The orders of
// events here are those seen on Windows and macOS.

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mock, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

const ELECTRON = `
import { EventEmitter } from 'node:events'
export class Notification extends EventEmitter {
  static isSupported() { return globalThis.supported }
  constructor(options) { super(); this.options = options; globalThis.made = this }
  show() {}
}
export const shell = {}
`
loadAsBuilt({ electron: ELECTRON, './mainContext': 'export const hiddenWindow = false\nexport const say = (en) => en', './outsideApp': 'export const openSystemPage = () => {}' })
const { followNotification, notificationHealth, sendTestNotification } = await import('./main/notificationDelivery.ts')
const computer = globalThis as unknown as { supported: boolean; made: EventEmitter }
computer.supported = true
mock.timers.enable({ apis: ['setTimeout'] })

test('one that Windows calls shown and then refuses is refused', async () => {
  const answer = sendTestNotification(false)
  computer.made.emit('show')
  mock.timers.tick(100)
  computer.made.emit('failed', {}, 'Settings prevent the notification from being delivered.')
  assert.equal(await answer, 'failed')
  mock.timers.tick(10_000)
  assert.equal(notificationHealth(), 'failed')
})

test('the next one that is shown clears it, and one with no word changes nothing', async () => {
  const silent = new EventEmitter()
  const none = followNotification(silent as never)
  mock.timers.tick(5000)
  assert.equal(await none, 'sent')
  assert.equal(notificationHealth(), 'failed')
  const shown = new EventEmitter()
  const answer = followNotification(shown as never)
  shown.emit('show')
  mock.timers.tick(1500)
  assert.equal(await answer, 'sent')
  assert.equal(notificationHealth(), 'ok')
})

test('one that macOS refuses at once is refused', async () => {
  const notification = new EventEmitter()
  const answer = followNotification(notification as never)
  notification.emit('failed', {}, 'UNErrorDomain error 1')
  assert.equal(await answer, 'failed')
  assert.equal(notificationHealth(), 'failed')
})

test('a computer that shows none is told apart', async () => {
  computer.supported = false
  assert.equal(notificationHealth(), 'unsupported')
  assert.equal(await sendTestNotification(false), 'unsupported')
})
