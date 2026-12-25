// Which agents' programs are set to their pace, and when (see main/agentPace.ts).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AgentPace } from './main/agentPace.ts'

function trial(set?: (pids: number[]) => Promise<void>) {
  const asked: string[] = []
  const later: (() => void)[] = []
  const ticks = new Set<() => void>()
  const pace = new AgentPace(
    async (pids) => {
      asked.push(pids.join(','))
      await set?.(pids)
    },
    {
      later: (then) => void later.push(then),
      every: (then) => {
        ticks.add(then)
        return () => void ticks.delete(then)
      },
    },
  )
  return { asked, later, ticks, pace }
}

test('an agent is set once as it starts', async () => {
  const { asked, pace } = trial()
  pace.started(10)
  pace.started(10)
  pace.started(0)
  await pace.settled()
  assert.deepEqual(asked, ['10'])
})

test('agents that start together are set together, after the first', async () => {
  const { asked, pace } = trial()
  for (const pid of [10, 11, 12]) pace.started(pid)
  await pace.settled()
  assert.deepEqual(asked, ['10', '11,12'])
})

test('one just started is looked at again, for an agent that comes after what starts it, until it ends', async () => {
  const { asked, later, pace } = trial()
  pace.started(10)
  await pace.settled()
  assert.equal(later.length, 2)
  later[0]?.()
  await pace.settled()
  assert.deepEqual(asked, ['10', '10'])
  pace.ended(10)
  later[1]?.()
  await pace.settled()
  assert.equal(asked.length, 2)
})

test('on battery all are looked at again and again, plugged in no more', async () => {
  const { asked, ticks, pace } = trial()
  pace.started(10)
  pace.started(11)
  await pace.settled()
  pace.power(true)
  pace.power(true)
  await pace.settled()
  assert.equal(ticks.size, 1)
  for (const tick of ticks) tick()
  await pace.settled()
  pace.ended(10)
  pace.power(false)
  await pace.settled()
  assert.equal(ticks.size, 0)
  assert.deepEqual(asked, ['10', '11', '10,11', '10,11', '10,11', '11'])
})

test('with no agent running nothing is started', async () => {
  const { asked, ticks, pace } = trial()
  pace.power(true)
  for (const tick of ticks) tick()
  await pace.settled()
  assert.equal(asked.length, 0)
})

test('a change that fails does not hold up the next', async () => {
  const { asked, pace } = trial(() => Promise.reject(new Error('not started')))
  pace.started(10)
  pace.started(11)
  await pace.settled()
  assert.deepEqual(asked, ['10', '11'])
})
