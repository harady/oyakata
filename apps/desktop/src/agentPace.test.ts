// Which agents' programs are set to their pace, and when (see main/agentPace.ts).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AgentPace, ON_BATTERY_MS, PLUGGED_IN_MS, type PacedAgent } from './main/agentPace.ts'

function trial(set?: () => Promise<void>) {
  const asked: string[] = []
  const last: { agents: PacedAgent[] } = { agents: [] }
  const later: (() => void)[] = []
  const ticks = new Map<() => void, number>()
  const clock = { now: 1000 }
  const pace = new AgentPace(
    async (agents) => {
      asked.push(agents.map(({ pid }) => pid).join(','))
      last.agents = agents
      await set?.()
    },
    {
      later: (then) => void later.push(then),
      every: (then, ms) => {
        ticks.set(then, ms)
        return () => void ticks.delete(then)
      },
      now: () => clock.now,
    },
  )
  return { asked, last, later, ticks, clock, pace }
}

test('an agent is set once as it starts', async () => {
  const { asked, pace } = trial()
  pace.started(10)
  pace.started(0)
  await pace.settled()
  assert.deepEqual(asked, ['10'])
})

test('each is asked for with when it was told to run, so that a later program of its ID is not it', async () => {
  const { last, clock, pace } = trial()
  pace.started(10)
  clock.now = 2000
  pace.started(11)
  await pace.settled()
  clock.now = 9000
  pace.lookAtAll()
  await pace.settled()
  assert.deepEqual(last.agents, [{ pid: 10, toldAt: 1000 }, { pid: 11, toldAt: 2000 }])
  // Its ID is an agent's again, without a word of its end.
  pace.started(10)
  await pace.settled()
  assert.deepEqual(last.agents, [{ pid: 10, toldAt: 9000 }])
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

test('all are looked at again and again, more often on battery', async () => {
  const { asked, ticks, pace } = trial()
  pace.started(10)
  pace.started(11)
  await pace.settled()
  pace.power(true)
  pace.power(true)
  await pace.settled()
  assert.deepEqual([...ticks.values()], [ON_BATTERY_MS])
  for (const tick of ticks.keys()) tick()
  await pace.settled()
  pace.ended(10)
  pace.power(false)
  await pace.settled()
  assert.deepEqual([...ticks.values()], [PLUGGED_IN_MS])
  assert.deepEqual(asked, ['10', '11', '10,11', '10,11', '10,11', '11'])
})

test('with no agent running nothing is started', async () => {
  const { asked, ticks, pace } = trial()
  pace.power(true)
  for (const tick of ticks.keys()) tick()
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
