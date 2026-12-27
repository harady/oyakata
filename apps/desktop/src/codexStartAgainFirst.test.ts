// A Codex chat that ran on over an update of the app, started as the version before starts Codex: it
// is started again before its next message, only with nothing under way or waiting in it. The chat's
// code (main/codexAppServerSessions.ts) is the real one; Codex answers as each test says.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, mock, test } from 'node:test'
import { codexRolloutInfo, type AgentInfo } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt({
  './appState': `export const sessionAccountFolder = () => undefined`,
  './bots': `export const botOfSession = () => undefined`,
  './givenFolders': `export const givenFoldersOf = () => []`,
  './worktrees': `export const sameFolder = (a, b) => a === b`,
})
const codex = await import('./main/codexAppServerSessions.ts')
const queues = await import('./main/queuedMessages.ts')

const dir = mkdtempSync(join(tmpdir(), 'oyakata-codex-again-'))
after(() => {
  mock.timers.reset()
  rmSync(dir, { recursive: true, force: true })
})
beforeEach(() => {
  mock.timers.reset()
  mock.timers.enable({ apis: ['setTimeout'] })
  queues.startQueuedMessages(join(dir, 'queued-messages.json'), () => true)
})

const THREAD = 'thread-1'
const settled = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
const BEFORE = { config: {}, layers: [{ name: { type: 'user' }, config: {} }] }
const NOW = { config: {}, layers: [{ name: { type: 'sessionFlags' }, config: { features: { instant_interrupt: false } } }] }

/** What Codex answers to each request, for a chat at rest that an earlier version started; a function hears its params, undefined: it never answers. */
type Answers = Record<string, unknown>
const AT_REST: Answers = {
  'config/read': BEFORE,
  'thread/read': (m: { threadId: string }) => ({ thread: { id: m.threadId, cwd: '/work', status: { type: 'idle' } } }),
  'thread/loaded/list': { data: [THREAD], nextCursor: null },
  'thread/backgroundTerminals/list': { data: [], nextCursor: null },
  'thread/goal/get': { goal: null },
}

/** What its record says of its latest turn. */
let recorded: () => Promise<AgentInfo | null> = async () => ({ permission: 'read-only', codexNetwork: false })

async function chat(answers: Answers = {}, own = false) {
  const asked: string[] = []
  let data: (line: string, again?: boolean) => void = () => {}
  const say = (o: unknown) => data(JSON.stringify(o) + '\n')
  const terminal = {
    write(line: string) {
      const m = JSON.parse(line)
      if (m.id === undefined || !m.method) return
      asked.push(m.method)
      const all = { ...AT_REST, ...answers }
      if (m.method in all && all[m.method] === undefined) return
      const said = all[m.method]
      const result = typeof said === 'function' ? said(m.params) : said ?? {}
      queueMicrotask(() => say(result instanceof Error ? { id: m.id, error: { code: -32601, message: result.message } } : { id: m.id, result }))
    },
    approvalAnswered() {},
  }
  const start = own ? { cwd: '/work', version: '1.0.0', resume: THREAD } : null
  data = codex.codexServerStarted('s', terminal as never, (() => {}) as never, start as never, () => {}, () => {}, (m) => assert.fail(m), () => undefined, () => {}, own ? undefined : { id: THREAD, cwd: '/work', recorded: () => recorded() })
  data('', true)
  await settled()
  asked.length = 0
  return { asked, say, end: () => codex.codexServerEnded('s', terminal as never) }
}
const again = async (may = () => true) => (await codex.codexStartAgainFirst('s', undefined, may)) !== null
const send = (text: string) => codex.codexServerSend('s', text, [], 'composer')

test('a chat at rest that an earlier version started is started again, and takes nothing until then', async () => {
  const p = await chat()
  assert.equal(await again(), true)
  assert.equal(send('go on'), false)
  // Asked for a second message meanwhile: it is being started again already.
  assert.equal(await again(), false)
  assert.equal(p.asked.includes('turn/start'), false)
  p.end()
})

test('one started as this version does is not, nor one whose Codex does not say, and nothing more is asked', async () => {
  for (const said of [NOW, {}, new Error('unknown method')]) {
    const p = await chat({ 'config/read': said })
    assert.equal(await again(), false)
    assert.equal(p.asked.length, 0)
    p.end()
  }
})

test('one this app started is never started again, whatever its Codex says', async () => {
  const p = await chat({ 'thread/resume': { thread: { id: THREAD, cwd: '/work' }, model: 'm' } }, true)
  assert.equal(codex.codexServerAtRest('s'), true)
  assert.equal(await again(), false)
  p.end()
})

test('a turn under way is not cut off, and the message goes into it', async () => {
  const p = await chat()
  p.say({ method: 'turn/started', params: { threadId: THREAD, turn: { id: 'turn-1', status: 'inProgress' } } })
  assert.equal(await again(), false)
  assert.equal(p.asked.length, 0)
  assert.equal(send('and this'), true)
  p.end()
})

test('what this app did not see begin keeps it: a command left running, an agent at work, a goal, a turn', async () => {
  const states = (busy: string) => (m: { threadId: string }) => ({ thread: { id: m.threadId, cwd: '/work', status: m.threadId === busy ? { type: 'active', activeFlags: [] } : { type: 'idle' } } })
  const kept: Answers[] = [
    { 'thread/backgroundTerminals/list': { data: [{ itemId: 'item-1', processId: '7', command: 'npm run dev' }] } },
    { 'thread/loaded/list': { data: ['agent-1', THREAD] }, 'thread/read': states('agent-1') },
    { 'thread/goal/get': { goal: { threadId: THREAD, objective: 'Ship it', status: 'active', tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 1, updatedAt: 1 } } },
  ]
  for (const answers of kept) {
    const p = await chat(answers)
    assert.equal(await again(), false, JSON.stringify(answers))
    assert.equal(send('go on'), true)
    p.end()
  }
})

test('an agent that is done, and a goal Codex does not know of, do not', async () => {
  const p = await chat({ 'thread/loaded/list': { data: ['agent-1', THREAD] }, 'thread/goal/get': new Error('goals are off') })
  assert.equal(await again(), true)
  p.end()
})

test('a message waiting to go next keeps it', async () => {
  queues.keepCodexQueue('s', [{ text: 'later', vendor: 'codex' }], false)
  const p = await chat()
  assert.equal(await again(), false)
  p.end()
  queues.keepCodexQueue('s', [], false)
})

test('a Codex that does not say what runs is left as it runs, and not asked again', async () => {
  for (const answers of [{ 'thread/loaded/list': undefined }, { 'thread/loaded/list': new Error('unknown method') }, { 'thread/backgroundTerminals/list': new Error('unknown method') }]) {
    const p = await chat(answers)
    const asked = again()
    await settled()
    mock.timers.tick(3000)
    assert.equal(await asked, false)
    p.asked.length = 0
    assert.equal(await again(), false)
    assert.equal(p.asked.length, 0)
    assert.equal(send('go on'), true)
    p.end()
  }
})

test('a turn that begins while Codex is asked is not cut off', async () => {
  const p = await chat({ 'thread/loaded/list': undefined })
  const asked = again()
  await settled()
  assert.equal(send('from the phone'), true)
  mock.timers.tick(3000)
  assert.equal(await asked, false)
  p.end()
})

test('it is started in the permission it runs in, and is left as it runs where that is not known to stay the same', async () => {
  const runs: [AgentInfo | null, string | undefined, string | null][] = [
    [{ permission: 'read-only', codexNetwork: false }, undefined, 'read-only'],
    [{ permission: 'read-only', codexNetwork: false }, 'read-only', 'read-only'],
    [{ permission: 'read-only', codexNetwork: false }, 'full-access', null],
    // No preset, as its record says it (see codexRolloutInfo), and one that Codex reviews itself.
    [codexRolloutInfo([JSON.stringify({ type: 'turn_context', payload: { model: 'm', approval_policy: 'never', sandbox_policy: { type: 'workspace-write', network_access: false } } })]), undefined, null],
    [{ permission: 'custom', codexNetwork: false }, undefined, null],
    // Not known yet.
    [null, undefined, null],
    [{ model: 'm' }, 'workspace-write', null],
    // The network of a workspace is compared too: here the settings have it on.
    [{ permission: 'workspace-write', codexNetwork: false }, undefined, null],
    [{ permission: 'workspace-write', codexNetwork: false }, 'workspace-write', null],
    [{ permission: 'workspace-write', codexNetwork: true }, 'workspace-write', 'workspace-write'],
  ]
  for (const [said, asks, starts] of runs) {
    recorded = async () => said
    const p = await chat({ 'config/read': (m: { includeLayers?: boolean }) => (m.includeLayers ? BEFORE : { config: { sandbox_workspace_write: { network_access: true } } }) })
    assert.equal(await codex.codexStartAgainFirst('s', asks, () => true), starts, JSON.stringify([said, asks]))
    assert.equal(send('go on'), starts === null)
    p.end()
  }
  recorded = async () => ({ permission: 'read-only', codexNetwork: false })
})

test('a record that takes too long is not waited for, and is read again for the next message', async () => {
  const known = recorded
  recorded = () => new Promise(() => {})
  const p = await chat()
  const asked = again()
  await settled()
  mock.timers.tick(3000)
  assert.equal(await asked, false)
  recorded = known
  assert.equal(await again(), true)
  p.end()
})

test('a change of permission that waits for the next turn goes with it', async () => {
  const p = await chat()
  codex.codexServerSetTurnOptions('s', { approvalPolicy: 'never', sandboxPolicy: { type: 'dangerFullAccess' } })
  assert.equal(await again(), false)
  p.end()
})

test('kept by the app once Codex has answered, it goes on taking messages', async () => {
  const p = await chat()
  let looks = 0
  assert.equal(await again(() => ++looks === 1), false)
  assert.equal(looks, 2)
  assert.equal(send('go on'), true)
  p.end()
})

test('the page starts the chat again once, and what is sent meanwhile goes after that, in order', async () => {
  const { sendToCodex, setStartAgain, codexStartedAgain } = await import('./renderer/src/codexStartAgain.ts')
  const did: string[] = []
  let first = true
  let started = () => {}
  const page = globalThis as { window?: unknown }
  page.window = { oyakata: { codexStartAgainFirst: async () => { const answer = first ? 'read-only' : null; first = false; return answer } } }
  try {
    setStartAgain(async (_id, permission) => {
      did.push('start ' + permission)
      await new Promise<void>((done) => { started = done })
    })
    const sent = ['one', 'two'].map((text) => sendToCodex('s', 'refuse', async (opening) => (did.push(`${text} ${opening}`), true)))
    await settled()
    assert.deepEqual(did, ['start read-only'])
    started()
    assert.deepEqual(await Promise.all(sent), [true, true])
    assert.deepEqual(did, ['start read-only', 'one refuse', 'two refuse'])
    assert.equal(await codexStartedAgain('s'), false)
    // The time it may take counts from when it was sent, not from when the chat runs again.
    await sendToCodex('s', 5000, async (opening) => (did.push(String(opening)), true))
    assert.ok(Number(did.at(-1)) > 4000)
  } finally {
    delete page.window
  }
})
