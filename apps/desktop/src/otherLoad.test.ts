// What perf-compare.mjs records of the rest of the computer (e2e/other-load.mjs).

import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error The checks' scripts are plain JavaScript.
import { otherUse, parseSnapshot, summarizeLoad } from '../e2e/other-load.mjs'

const second = 10_000_000

test('other programs are all but this one and what it starts', () => {
  const before = parseSnapshot(`0|0,0,0,System Idle Process|10,1,0,node.exe|20,1,${second},encoder.exe`)
  // 11 and 12 start below this program, the later one listed first.
  const after = parseSnapshot(
    `${10 * second}|0,0,${30 * second},System Idle Process|10,1,${5 * second},node.exe|12,11,${5 * second},app.exe|11,10,${second},shell.exe|20,1,${9 * second},encoder.exe|30,1,${second},WmiPrvSE.exe|40,1,${2 * second},a,b.exe`,
  )
  const ours = new Set([10])
  const use = otherUse(before, after, ours, 4)
  assert.deepEqual([...ours].sort(), [10, 11, 12])
  // 8 s of the encoder and all 2 s of the new process, of 40 s on 4 processors.
  assert.equal(use.other, 25)
  assert.deepEqual(use.top, { name: 'encoder.exe', percent: 20 })
})

test('an ID taken again counts as a new process', () => {
  const before = parseSnapshot(`0|20,1,${50 * second},old.exe`)
  const after = parseSnapshot(`${10 * second}|20,1,${second},new.exe`)
  assert.equal(otherUse(before, after, new Set(), 1).other, 10)
})

test('a run is unreliable when others were busy in more than a quarter of it', () => {
  const samples = (...others: number[]) => others.map((other) => ({ whole: other + 10, other, top: { name: 'encoder.exe', percent: other } }))
  assert.equal(summarizeLoad(samples(2, 3, 4, 60)).busy, false)
  const busy = summarizeLoad(samples(2, 3, 50, 60))
  assert.equal(busy.busy, true)
  assert.equal(busy.max, 60)
  assert.equal(busy.other, 26.5)
  assert.deepEqual(busy.top, { name: 'encoder.exe', percent: 60 })
  assert.equal(summarizeLoad([]), null)
})
