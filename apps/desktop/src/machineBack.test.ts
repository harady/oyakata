// What becomes of the sessions of another machine whose connection went (src/main/machineBack.ts).
// The machine, its host and the clock of the tries are stand-ins.

import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

type Answer = { ok: false; error: string; said?: string }
const there = {
  sent: [] as [string, unknown][],
  statuses: new Map<string, { status: string }>(),
  ptys: new Map<string, object>(),
  sessions: new Map<string, { id: string; vendor: string; archived?: boolean; chatOnly?: boolean }>(),
  /** What its host runs. */
  runs: new Set<string>(),
  connection: null as object | null,
  replaced: 0,
  /** What the next tries answer; none left, the machine is there. */
  answers: [] as (Answer | Promise<Answer>)[],
  tries: 0,
  settings: 'user me\n',
  /** Run as the machine is asked who it is, between its being reached and its sessions being taken up. */
  asked: undefined as (() => void) | undefined,
  reached: (_: object) => {},
  lost: (_key: string, _ids: string[]) => {},
}
Object.assign(globalThis, { there })

loadAsBuilt({
  '../shared/hiddenChild': `export const execFileHidden = (file, args, options, done) => done(null, there.settings, '')`,
  './appState': 'export const sessionById = (id) => there.sessions.get(id)',
  './mainContext': `export const { statuses, ptys } = there
export const claudeSessions = new Set(), codexSessions = new Set(), endedAgents = new Set(), starting = new Map(), statusSources = new Map()
export const send = (channel, what) => there.sent.push([channel, what])`,
  './farConversations': 'export const machineName = (m) => `${m.kind}:${m.name}`',
  './machineIdentity': 'export const timesReplaced = () => there.replaced',
  './machineReady': `export const machineSaidWho = async () => { there.asked?.(); return true }
export const onMachineReached = (listener) => { there.reached = listener }
export const reachQuietly = async (machine) => {
  there.tries++
  const answer = there.answers.shift()
  if (answer) return await answer
  there.connection = {}
  there.reached(machine)
  return { ok: true }
}`,
  './mobile': 'export const mobileChanged = () => {}',
  './sessionHost': `export const machineConnection = () => there.connection
export const onMachineLost = (listener) => { there.lost = listener }
export const runsOnMachine = (machine, id) => there.runs.has(id)`,
})
const back = await import('./main/machineBack.ts')

const box = { kind: 'ssh', name: 'box' } as const
let took: string[] = []
let ended: string[] = []
back.startMachineBack({
  takeUp: ({ id }) => (took.push(id), there.ptys.set(id, {}), true),
  ended: ({ id }) => void ended.push(id),
})
const settle = () => new Promise((r) => setImmediate(r))
const away = () => Object.entries(back.reconnectingNow()).flatMap(([id, { left }]) => (left ? [] : [id]))
const why = (id: string) => back.reconnectingNow()[id]?.left
const until = async (what: () => boolean) => {
  for (const end = Date.now() + 5_000; Date.now() < end && !what(); await new Promise((r) => setTimeout(r, 10)));
  assert.ok(what())
}

/** The machine reached with these sessions there, then cut off from them. */
async function cut(machine: { kind: 'ssh' | 'wsl'; name: string }, ...ids: string[]): Promise<void> {
  there.connection = {}
  there.reached(machine)
  await settle()
  for (const id of ids) {
    there.sessions.set(id, { id, vendor: 'shell' })
    there.statuses.set(id, { status: 'working' })
    there.runs.add(id)
  }
  goes(machine, ...ids)
}
function goes(machine: { kind: string; name: string }, ...ids: string[]): void {
  there.connection = null
  there.lost(`${machine.kind}:${machine.name}`, ids)
  for (const id of ids) {
    there.ptys.delete(id)
    back.keepForReturn({ sessionId: id } as Parameters<typeof back.keepForReturn>[0])
  }
}

beforeEach(() => {
  for (const id of [...there.sessions.keys()]) back.noLongerAway(id)
  Object.assign(there, { sent: [], runs: new Set(), connection: null, replaced: 0, answers: [], tries: 0, settings: 'user me\n' })
  there.ptys.clear()
  there.sessions.clear()
  took = []
  ended = []
})

test('what runs on there is taken up, and what ended there has ended', async () => {
  await cut(box, 'a', 'b')
  assert.deepEqual(back.reconnectingNow(), { a: { machine: 'box' }, b: { machine: 'box' } })
  assert.equal(back.reconnecting('a'), true)
  there.runs.delete('b')
  await until(() => !away().length)
  assert.deepEqual([took, ended, there.tries], [['a'], ['b'], 1])
  // A page hears who came back before it hears that nobody is away.
  assert.deepEqual(there.sent.slice(-2), [['machine:taken-up', ['a']], ['machine:reconnecting', {}]])
})

test('one asked for is tried at once, and says how it went', async () => {
  there.answers = [{ ok: false, error: 'ssh: connect to host box port 22: Network is unreachable' }]
  await cut(box, 'a')
  assert.equal(await back.reconnectNow('a'), 'away')
  assert.equal(back.reconnecting('a'), true)
  assert.equal(await back.reconnectNow('a'), 'back')
  assert.deepEqual(took, ['a'])
  assert.equal(await back.reconnectNow('nobody'), 'ended')
})

test('turned away, it has ended, and is taken up once the person reaches the machine', async () => {
  // The last line alone would read as a machine that is away.
  there.answers = [{ ok: false, error: 'Connection closed by UNKNOWN port 65535', said: 'me@box: Permission denied (publickey).\nConnection closed by UNKNOWN port 65535' }]
  await cut(box, 'a')
  assert.equal(await back.reconnectNow('a'), 'ended')
  assert.deepEqual([ended, away(), there.tries, why('a')], [['a'], [], 1, 'sign-in'])
  there.connection = {}
  there.reached(box)
  await settle()
  assert.deepEqual([took, ended], [['a'], ['a']])
})

test('a machine that may ask, or a distribution of WSL, is left to the person', async () => {
  there.settings = 'user me\nproxyjump jump\n'
  await cut({ kind: 'ssh', name: 'behind' }, 'a')
  await cut({ kind: 'wsl', name: 'Ubuntu' }, 'b')
  assert.deepEqual([away(), back.reconnecting('a'), back.reconnecting('b')], [[], false, false])
  assert.deepEqual([why('a'), why('b')], ['jump', 'wsl'])
  // Said to have ended by the terminals themselves, as before.
  assert.deepEqual(ended, [])
})

test('one removed meanwhile is not waited for, nor tried for', async () => {
  await cut(box, 'a')
  back.noLongerAway('a')
  assert.deepEqual(away(), [])
  await new Promise((r) => setTimeout(r, 1_500))
  assert.deepEqual([there.tries, took, ended], [0, [], []])
})

test('given up on, it is tried again once the computer wakes or has a network, and only then', async () => {
  const away = { ok: false as const, error: 'ssh: connect to host box port 22: Network is unreachable' }
  there.answers = [away]
  await cut(box, 'a', 'b')
  const now = Date.now
  try {
    Date.now = () => now() + 11 * 60_000
    await until(() => ended.length === 2)
  } finally {
    Date.now = now
  }
  assert.deepEqual([there.tries, why('a')], [1, 'given-up'])
  // One removed leaves the other to come back.
  back.noLongerAway('b')
  there.answers = [away]
  back.networkIsBack()
  await until(() => took.length === 1)
  assert.deepEqual([there.tries, took], [3, ['a']])
  back.networkIsBack()
  await settle()
  assert.equal(there.tries, 3)
})

test('waking tries no machine that turned the app away, or that may ask', async () => {
  there.answers = [{ ok: false, error: 'me@box: Permission denied (publickey).' }]
  await cut(box, 'a')
  await back.reconnectNow('a')
  there.settings = 'proxyjump jump\n'
  await cut({ kind: 'ssh', name: 'behind' }, 'b')
  back.networkIsBack()
  await settle()
  assert.deepEqual([there.tries, took], [1, []])
})

test('a try the computer slept through turns nobody away', async () => {
  let ends = (_: Answer): void => {}
  there.answers = [new Promise<Answer>((done) => (ends = done))]
  await cut(box, 'a')
  await until(() => there.tries === 1)
  const now = Date.now
  try {
    // Shut for an hour while the machine was asked: its time to answer is long over on waking.
    Date.now = () => now() + 60 * 60_000
    ends({ ok: false, error: 'Its session host did not answer' })
    await until(() => took.length === 1)
  } finally {
    Date.now = now
  }
  assert.deepEqual([there.tries, took, ended], [2, ['a'], []])
})

test('turned away in a try the computer slept through, it is not tried again', async () => {
  for (const said of ['Host key verification failed.', 'me@box: Permission denied (publickey).']) {
    let ends = (_: Answer): void => {}
    there.answers = [new Promise<Answer>((done) => (ends = done))]
    there.tries = 0
    await cut(box, 'a')
    await until(() => there.tries === 1)
    const now = Date.now
    try {
      Date.now = () => now() + 60 * 60_000
      ends({ ok: false, error: said })
      await until(() => ended.length === 1)
      back.networkIsBack()
      await settle()
    } finally {
      Date.now = now
    }
    assert.deepEqual([said, there.tries, took, ended], [said, 1, [], ['a']])
    back.noLongerAway('a')
    ended = []
  }
})

test('nothing is taken up on another machine that answers to the name', async () => {
  await cut(box, 'a')
  there.replaced = 1
  assert.equal(await back.reconnectNow('a'), 'ended')
  assert.deepEqual([took, ended], [[], ['a']])
})

test('a chat over ACP and a session put away are not reconnected', async () => {
  await cut(box)
  there.sessions.set('acp', { id: 'acp', vendor: 'antigravity', chatOnly: true })
  there.sessions.set('old', { id: 'old', vendor: 'shell', archived: true })
  goes(box, 'acp', 'old', 'unknown')
  assert.deepEqual(away(), [])
})

test('cut off again before it was taken up, it waits on', async () => {
  await cut(box, 'a')
  there.asked = () => {
    there.asked = undefined
    goes(box, 'a')
  }
  const said = await back.reconnectNow('a')
  assert.deepEqual([said, took, ended, away()], ['away', [], [], ['a']])
  assert.equal(await back.reconnectNow('a'), 'back')
  assert.deepEqual([took, ended], [['a'], []])
})
back.stopReconnecting()
