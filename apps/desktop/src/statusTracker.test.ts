import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentEvent } from './shared/api'
import { StatusTracker, type TrackedStatus } from './shared/statusTracker.ts'

/** A session's status as its hooks go by; each change told, as `status` or `status:end`. */
function session(): { hook: (name: string, more?: Partial<AgentEvent>) => void; told: () => string[]; tracker: StatusTracker } {
  let told: string[] = []
  const tracker = new StatusTracker('hooks', (s: TrackedStatus) => told.push(s.end ? `${s.status}:${s.end}` : s.status))
  tracker.started()
  told = []
  return {
    hook: (name, more = {}) => tracker.hook({ name, ...more } as AgentEvent),
    told: () => told.splice(0),
    tracker,
  }
}

test('a turn an error or the usage limit ended says so, until the next one begins', () => {
  const { hook, told, tracker } = session()
  hook('UserPromptSubmit')
  hook('StopFailure', { error: 'server_error' })
  hook('Notification', { notificationType: 'idle_prompt' })
  assert.deepEqual(told(), ['working', 'waiting:failed'])
  assert.equal(tracker.current().end, 'failed')
  hook('UserPromptSubmit')
  hook('Stop')
  assert.deepEqual(told(), ['working', 'waiting'])
  hook('UserPromptSubmit')
  hook('StopFailure', { error: 'rate_limit', usageLimit: true })
  assert.deepEqual(told(), ['working', 'waiting:limit'])
  // /clear begins another conversation.
  hook('SessionEnd', { reason: 'clear' })
  assert.deepEqual(told(), ['waiting'])
})

test('of an end told twice, the most that was said stays, in either order', () => {
  const { hook, told } = session()
  for (const ends of [[{}, { usageLimit: true as const }], [{ usageLimit: true as const }, {}]]) {
    hook('UserPromptSubmit')
    for (const more of ends) hook('StopFailure', more)
    assert.equal(told().at(-1), 'waiting:limit')
  }
})

test('when the limit resets is kept with that end, whichever hook says it, and goes with it', () => {
  const { hook, tracker } = session()
  hook('UserPromptSubmit')
  hook('StopFailure', { usageLimit: true, limitResetsAt: 5 })
  hook('StopFailure', { usageLimit: true })
  assert.equal(tracker.current().resetsAt, 5)
  hook('UserPromptSubmit')
  assert.equal(tracker.current().resetsAt, undefined)
  hook('StopFailure', { usageLimit: true })
  assert.equal(tracker.current().resetsAt, undefined)
})

test('a turn the person stopped is only over', () => {
  const { hook, told } = session()
  hook('UserPromptSubmit')
  hook('Interrupt')
  assert.deepEqual(told(), ['working', 'waiting'])
})

test('with only a monitor left, the turn is over; with other work too, it is in the background', () => {
  const { hook, told, tracker } = session()
  hook('UserPromptSubmit')
  hook('Stop', { background: [{ id: 'm1', watch: true }] })
  hook('Stop')
  assert.deepEqual(told(), ['working', 'waiting:watching'])
  hook('UserPromptSubmit')
  hook('Stop', { background: [{ id: 'm1', watch: true }, { id: 'a1' }] })
  hook('Stop')
  assert.deepEqual(told(), ['working', 'background'])
  // A turn that failed calls for the person, whatever goes on.
  hook('UserPromptSubmit')
  hook('StopFailure')
  assert.deepEqual(told(), ['working', 'waiting:failed'])
  tracker.dispose()
})

test('an agent whose hooks never come is estimated from activity, until one does', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const { hook, told, tracker } = session()
  const prints = (ms: number) => {
    for (let at = 0; at < ms; at += 500) {
      tracker.output('.')
      t.mock.timers.tick(500)
    }
  }
  // A prompt of its own (whether the folder is trusted), after which it stays still.
  tracker.input('\r')
  tracker.output('Welcome')
  t.mock.timers.tick(10_000)
  assert.deepEqual([told(), tracker.current().source], [[], 'hooks'])
  // A turn.
  tracker.input('\r')
  prints(5000)
  assert.deepEqual([told(), tracker.current().source], [['working'], 'activity'])
  t.mock.timers.tick(5000)
  assert.deepEqual(told(), ['quiet'])
  tracker.input('\r')
  assert.deepEqual(told(), ['working'])
  // They come after all.
  hook('Stop')
  assert.deepEqual([told(), tracker.current().source], [['waiting'], 'hooks'])
  tracker.input('\r')
  prints(5000)
  assert.deepEqual(told(), [], 'hooks that came once are waited for')
  tracker.dispose()
})
