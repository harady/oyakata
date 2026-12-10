import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { mock, test } from 'node:test'
import { endWhenSilent } from './main/updateTimeout.ts'

function start() {
  mock.timers.enable({ apis: ['setTimeout'] })
  const request = Object.assign(new EventEmitter(), { aborted: false, abort() { this.aborted = true } })
  const failed: string[] = []
  endWhenSilent(request, (e) => failed.push(e.message), 1000)
  return { request, failed }
}

test('a server that never answers is given up on', () => {
  const { request, failed } = start()
  mock.timers.tick(999)
  assert.deepEqual(failed, [])
  mock.timers.tick(1)
  assert.deepEqual(failed, ['Request timed out'])
  assert.equal(request.aborted, true)
  mock.timers.reset()
})

test('a download that keeps coming is not cut off, one that stops is', () => {
  const { request, failed } = start()
  const response = new EventEmitter()
  request.emit('response', response)
  for (let i = 0; i < 5; i++) {
    mock.timers.tick(900)
    response.emit('data')
  }
  assert.deepEqual(failed, [])
  mock.timers.tick(1000)
  assert.deepEqual(failed, ['Request timed out'])
  mock.timers.reset()
})

test('nothing is said after the answer ended, the request failed or it moved elsewhere', () => {
  for (const finish of ['end', 'error', 'redirect']) {
    const { request, failed } = start()
    const response = new EventEmitter()
    if (finish === 'end') {
      request.emit('response', response)
      response.emit('end')
    } else request.emit(finish, finish === 'error' ? new Error('x') : undefined)
    mock.timers.tick(5000)
    assert.deepEqual(failed, [], finish)
    assert.equal(request.aborted, false, finish)
    mock.timers.reset()
  }
})

// The limit is put in place of a part of electron-updater's: say so if an update of it moves that.
test('electron-updater still has the parts the limit takes the place of', () => {
  const updater = createRequire(import.meta.url).resolve('electron-updater/package.json')
  const runtime = createRequire(updater).resolve('builder-util-runtime/package.json')
  const read = (from: string, file: string): string => readFileSync(join(dirname(from), 'out', file), 'utf8')
  assert.ok(read(runtime, 'httpExecutor.js').includes('this.addTimeOutHandler(request, reject, timeout)'))
  assert.ok(read(updater, 'AppUpdater.js').includes('this.httpExecutor = new '))
})
