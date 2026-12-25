import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEarlyKeys, EARLY_KEYS_MS } from './main/earlyKeys.ts'

function setup() {
  const got: string[] = []
  const told: string[] = []
  const timers: { then: () => void; ms: number }[] = []
  let runs = true
  const keys = createEarlyKeys({
    write: (_id, data) => runs && !!got.push(data),
    dropped: (id) => told.push(id),
    later: (then, ms) => {
      const timer = { then, ms }
      timers.push(timer)
      return () => void (timers.includes(timer) && timers.splice(timers.indexOf(timer), 1))
    },
  })
  return { keys, got, told, timers, end: () => (runs = false), pass: () => { while (timers.length) timers.shift()!.then() } }
}

test('what was typed is given in order once the terminal is taken up, Enter apart, with what follows after it', () => {
  const { keys, got, told, timers, pass } = setup()
  for (const k of ['l', 's', '\x1b[I', '\r', '\x1b[200~pasted\x1b[201~', '\x03']) keys.keep('s', k)
  assert.deepEqual(got, [])
  assert.equal(keys.follows('s', 'x'), false)
  keys.give('s')
  assert.deepEqual(got, ['l', 's'])
  assert.equal(keys.follows('s', 'after'), true)
  assert.ok(timers.every((t) => t.ms < 1000))
  pass()
  assert.deepEqual(got, ['l', 's', '\r', '\x1b[200~pasted\x1b[201~', '\x03', 'after'])
  assert.equal(keys.follows('s', 'x'), false)
  assert.deepEqual(told, [])
})

test('kept too long, all of it is let go of and said once, with what is typed until the terminal is there', () => {
  const { keys, got, told, timers, pass } = setup()
  keys.keep('s', 'a')
  assert.equal(timers[0]!.ms, EARLY_KEYS_MS)
  pass()
  keys.keep('s', 'b')
  keys.give('s')
  assert.deepEqual([got, told], [[], ['s']])
  keys.keep('s', 'c')
  keys.give('s')
  assert.deepEqual(got, ['c'])
})

test('started anew or ended, it is given nothing', () => {
  const { keys, got, told, timers } = setup()
  keys.keep('s', 'a')
  keys.drop('s')
  keys.drop('s')
  keys.give('s')
  assert.deepEqual([got, told, timers.length], [[], ['s'], 0])
  keys.keep('s', 'b')
  keys.forget('s')
  keys.give('s')
  assert.deepEqual([got, told, timers.length], [[], ['s'], 0])
})

test('one that ends while it is given them is told of', () => {
  const { keys, got, told, end, pass } = setup()
  for (const k of ['a', '\r', 'b']) keys.keep('s', k)
  keys.give('s')
  end()
  pass()
  assert.deepEqual([got, told], [['a'], ['s']])
})
