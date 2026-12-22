import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SendWaits } from './main/sendWait.ts'

const reader = (message: string) => () => async () => ({ ok: true, message })

test('a held message ignores earlier turns and keeps its answer if completion arrives before delivery confirmation', async () => {
  const waits = new SendWaits()
  const result = waits.open('one', 'worker', 'sender', 1)
  waits.boundary('worker')
  waits.attempting(['one'], reader('refused attempt'))
  waits.boundary('worker')
  waits.retry('one')
  waits.attempting(['one'], reader('final answer'))
  waits.boundary('elsewhere', 'unrelated failure')
  waits.boundary('worker')
  waits.boundary('worker', 'a later turn failed')
  waits.taken('one')
  assert.deepEqual(await result, { ok: true, message: 'final answer' })
})

test('messages delivered together observe the same turn, independently of later queued mail', async () => {
  const waits = new SendWaits()
  const results = ['a', 'b', 'c'].map((id) => waits.open(id, 'worker', 'sender', 1))
  let cursors = 0
  waits.attempting(['a', 'b'], () => reader(String(++cursors))())
  waits.taken('b')
  waits.boundary('worker')
  waits.taken('a')
  waits.attempting(['c'], reader('second'))
  waits.taken('c')
  waits.boundary('worker')
  assert.deepEqual((await Promise.all(results)).map((r) => r.message), ['1', '1', 'second'])
})

test('timeout releases only the waiting caller, even when a second message reaches the same turn', async () => {
  const waits = new SendWaits()
  const short = waits.open('a', 'worker', 'sender', 0.01)
  const other = waits.open('b', 'worker', 'another', 1)
  waits.attempting(['a', 'b'], reader('done'))
  waits.taken('a')
  waits.taken('b')
  assert.equal((await short).exitCode, 2)
  waits.boundary('worker')
  assert.deepEqual(await other, { ok: true, message: 'done' })
})

test('failed delivery, failed turn, and stopping either session or the app end the wait with an error', async () => {
  for (const event of ['lost', 'interrupted', 'worker', 'sender', 'shutdown']) {
    const waits = new SendWaits()
    const result = waits.open('mail', 'worker', 'sender', 1)
    if (event === 'lost') waits.failed('mail')
    else if (event === 'interrupted') {
      waits.attempting(['mail'], reader('partial answer'))
      waits.taken('mail')
      waits.boundary('worker', 'interrupted')
    } else waits.stopped(event === 'shutdown' ? undefined : event)
    const reply = await result
    assert.equal(reply.ok, false)
    assert.equal(reply.exitCode, undefined)
  }
})

test('a session stopped to start again keeps the wait for a message it has not taken, not for one it was answering', async () => {
  const waits = new SendWaits()
  const answering = waits.open('answering', 'worker', 'sender', 1)
  const held = waits.open('held', 'worker', 'sender', 1)
  const asked = waits.open('asked', 'another', 'worker', 1)
  const answered = waits.open('answered', 'worker', 'sender', 1)
  waits.attempting(['answered'], reader('before the stop'))
  waits.taken('answered')
  waits.boundary('worker')
  waits.attempting(['answering'], reader('cut off'))
  waits.taken('answering')
  waits.stopped('worker', true)
  assert.equal((await answering).ok, false)
  assert.equal((await asked).ok, false)
  assert.deepEqual(await answered, { ok: true, message: 'before the stop' })
  waits.attempting(['held'], reader('after the restart'))
  waits.taken('held')
  waits.boundary('worker')
  assert.deepEqual(await held, { ok: true, message: 'after the restart' })
})

test('a message on its way into a session stopped to start again is waited for till it is known whether it went in', async () => {
  const waits = new SendWaits()
  const refused = waits.open('refused', 'worker', 'sender', 1)
  const taken = waits.open('taken', 'worker', 'sender', 1)
  waits.attempting(['refused', 'taken'], reader('lost with the stop'))
  waits.stopped('worker', true)
  waits.retry('refused')
  // A turn of its after the start, before either message is known of, answers neither.
  waits.boundary('worker')
  waits.taken('taken')
  assert.equal((await taken).ok, false)
  waits.attempting(['refused'], reader('after the restart'))
  waits.taken('refused')
  waits.boundary('worker')
  assert.deepEqual(await refused, { ok: true, message: 'after the restart' })
})
