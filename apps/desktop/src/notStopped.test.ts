// Which sessions are told of as not stopped: once their time is up, until they end, over a lost
// connection and a restart of the app; and which can be asked to end again.

import { strict as assert } from 'node:assert'
import { mock, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import type { NotStopped } from './shared/api.ts'

loadAsBuilt()
const { ENDING_MS, endAsked, endedNow, endingHostCame, endingHostGone, endThemAgain, notStopped, onNotStopped } = await import('./main/notStopped.ts')

mock.timers.enable({ apis: ['setTimeout'] })
const told: NotStopped[][] = []
onNotStopped((list) => told.push(list), (id) => (id === 's_named' ? 'Fix the login' : undefined))
const hostOf = (machine: string | null, endsAgain = true, takesAll = true) => {
  const asked: number[] = []
  return { machine, endsAgain, takesAll, asked, endAgain: (_id: string, pid: number) => void asked.push(pid) }
}
const states = () => notStopped().map(({ title, machine, state }) => [title, machine, state])

test('one that ends in time is never told of; one that does not is, until it ends', () => {
  const host = hostOf(null)
  endAsked(host, 's_named', 1)
  endAsked(host, 's_other', 2, 'C:\\work\\api')
  mock.timers.tick(ENDING_MS - 1)
  endedNow(host, 1)
  assert.equal(told.length, 0)
  mock.timers.tick(1)
  assert.deepEqual(states(), [['api', undefined, 'again']])
  assert.equal(told.length, 1)
  endedNow(host, 2)
  assert.equal(told.at(-1)!.length, 0)
})

test('asked again, it says whether it ended', async () => {
  const host = hostOf(null)
  endAsked(host, 's_named', 3)
  mock.timers.tick(ENDING_MS)
  const [{ key }] = notStopped() as [NotStopped]
  const first = endThemAgain([key])
  assert.deepEqual(host.asked, [3])
  mock.timers.tick(ENDING_MS)
  assert.equal(await first, false)
  const second = endThemAgain([key])
  endedNow(host, 3)
  assert.equal(await second, true)
  assert.equal(notStopped().length, 0)
})

test('a host of an earlier version is not asked again', async () => {
  const host = hostOf(null, false)
  endAsked(host, 's_named', 4)
  mock.timers.tick(ENDING_MS)
  assert.deepEqual(states(), [['Fix the login', undefined, 'quit']])
  assert.equal(await endThemAgain([notStopped()[0]!.key]), false)
  assert.equal(host.asked.length, 0)
  // Where its programs do not end with it, quitting is not said to end them.
  const elsewhere = hostOf('ssh:build-box', false, false)
  endAsked(elsewhere, 's_named', 9)
  mock.timers.tick(ENDING_MS)
  assert.deepEqual([notStopped()[1]!.state, notStopped()[1]!.pid], ['alone', 9])
  endedNow(elsewhere, 9)
  // This computer's host takes what it runs with it.
  endingHostGone(host)
  assert.equal(notStopped().length, 0)
})

test('while a machine is not connected it cannot be told; connected again, its host says', () => {
  const before = hostOf('ssh:build-box')
  endAsked(before, 's_named', 5)
  endAsked(before, 's_other', 6, '/home/me/docs')
  mock.timers.tick(ENDING_MS)
  endingHostGone(before)
  assert.deepEqual(states(), [['Fix the login', 'build-box', 'apart'], ['docs', 'build-box', 'apart']])
  const after = hostOf('ssh:build-box')
  endingHostCame(after, [{ id: 's_named', pid: 5 }])
  assert.deepEqual(states(), [['Fix the login', 'build-box', 'again']])
  // Another machine may have a program of the same number.
  endedNow(hostOf('ssh:other-box'), 5)
  assert.equal(notStopped().length, 1)
  endedNow(after, 5)
  assert.equal(notStopped().length, 0)
})

test('the app started again tells of what its host is still ending, by the title the host kept', () => {
  const host = hostOf(null)
  endingHostCame(host, [{ id: 's_gone', pid: 7, title: 'Removed one', cwd: '/work/api' }, { id: 's_cleared', pid: 8, cwd: '/work/web' }])
  assert.equal(notStopped().length, 0)
  mock.timers.tick(ENDING_MS)
  assert.deepEqual(states(), [['Removed one', undefined, 'again'], ['web', undefined, 'again']])
  endedNow(host, 7)
  endedNow(host, 8)
})
