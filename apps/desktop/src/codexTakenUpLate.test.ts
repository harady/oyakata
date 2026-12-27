// A Codex chat that ran on while the app was updated, taken up while the computer is slow: Codex
// answers late, or not the first time. What the person sent meanwhile must go, or be given back.
// The chat's code (main/codexAppServerSessions.ts) is the real one; Codex answers when told to here.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, mock, test } from 'node:test'
import { mergeAgentInfo, type AgentInfo, type CodexNextTurn, type LaunchOptions } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt({
  './appState': `export const sessionAccountFolder = () => undefined`,
  './bots': `export const botOfSession = () => undefined`,
  './givenFolders': `export const givenFoldersOf = () => []`,
  './worktrees': `export const sameFolder = (a, b) => a === b`,
})
const codex = await import('./main/codexAppServerSessions.ts')
const queues = await import('./main/queuedMessages.ts')

const dir = mkdtempSync(join(tmpdir(), 'oyakata-codex-late-'))
const warn = mock.method(console, 'warn', () => {})
after(() => {
  mock.timers.reset()
  rmSync(dir, { recursive: true, force: true })
})
beforeEach(() => {
  mock.timers.reset()
  mock.timers.enable({ apis: ['setTimeout'] })
  warn.mock.resetCalls()
  queues.startQueuedMessages(join(dir, 'queued-messages.json'), () => true)
})

const THREAD = 'thread-1'
const settled = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }
const wait = async (ms: number) => {
  for (let at = 0; at < ms; at += 500) {
    mock.timers.tick(500)
    await settled()
  }
}

/** The app takes up a chat whose Codex answers `thread/read` only as told. */
async function takenUp(id: string | null = THREAD, recorded?: () => Promise<AgentInfo | null>, waits?: { nextTurn: CodexNextTurn; launch: LaunchOptions }) {
  const reads: number[] = []
  const turns: string[] = []
  const told: { pending: boolean; stuck?: boolean }[] = []
  let info: AgentInfo = {}
  let data: (line: string, again?: boolean) => void = () => {}
  const say = (o: unknown) => data(JSON.stringify(o) + '\n')
  const terminal = {
    write(line: string) {
      const m = JSON.parse(line)
      if (m.method === 'thread/read') reads.push(m.id)
      else if (m.method === 'turn/start') {
        turns.push(m.params.input.map((x: { text?: string }) => x.text).join(' '))
        const turn = { id: `turn-${turns.length}`, status: 'inProgress' }
        queueMicrotask(() => {
          say({ id: m.id, result: { turn } })
          say({ method: 'turn/started', params: { threadId: THREAD, turn } })
        })
      } else if (m.id !== undefined && m.method) queueMicrotask(() => say({ id: m.id, result: {} }))
    },
    approvalAnswered() {},
  }
  const page = (channel: string, _id: unknown, event: { kind: string; pending: boolean; stuck?: boolean }) => {
    if (channel === 'agent:info') info = mergeAgentInfo(info, event as AgentInfo)
    if (channel === 'stream:event' && event.kind === 'send-queued') told.push({ pending: event.pending, ...(event.stuck ? { stuck: true } : {}) })
  }
  data = codex.codexServerStarted('s', terminal as never, page as never, null, () => {}, () => {}, (m) => assert.fail(m), () => undefined, () => {}, id ? { id, cwd: '/work', ...(recorded ? { recorded } : {}), ...waits } : undefined)
  data('', true)
  await settled()
  return {
    reads, turns, told,
    info: () => info,
    async answer(at: number, status = 'idle') {
      say({ id: reads[at], result: { thread: { id: THREAD, cwd: '/work', status: { type: status } } } })
      await settled()
    },
    async endTurn(turn: string) {
      say({ method: 'turn/completed', params: { threadId: THREAD, turn: { id: turn, status: 'completed', error: null } } })
      await settled()
    },
    end: () => codex.codexServerEnded('s', terminal as never),
  }
}
const send = (text: string) => codex.codexServerSend('s', text, [], 'composer')

test('an answer that comes after five seconds opens the chat, and what was sent meanwhile goes', async () => {
  const p = await takenUp()
  assert.ok(send('go on'))
  await wait(5000)
  assert.deepEqual(p.turns, [])
  await p.answer(0)
  assert.deepEqual([p.turns, p.told.at(-1)], [['go on'], { pending: false }])
  p.end()
})

test('a question Codex never answers is asked again, and what was sent goes with the answer to that', async () => {
  const p = await takenUp()
  assert.ok(send('go on'))
  await wait(4000)
  assert.ok(p.reads.length > 1)
  await p.answer(p.reads.length - 1)
  assert.deepEqual(p.turns, ['go on'])
  p.end()
})

test('a message sent long after Codex was given up on asks it again', async () => {
  const p = await takenUp()
  await wait(120_000)
  const before = p.reads.length
  assert.ok(send('go on'))
  await settled()
  assert.equal(p.reads.length, before + 1)
  await p.answer(before)
  assert.deepEqual(p.turns, ['go on'])
  p.end()
})

test('however many answers come in the end, each message goes once and in order', async () => {
  const p = await takenUp()
  assert.ok(send('first') && send('second'))
  await wait(10_000)
  for (let i = 0; i < p.reads.length; i++) await p.answer(i)
  assert.deepEqual(p.turns, ['first'])
  await p.endTurn('turn-1')
  assert.deepEqual(p.turns, ['first', 'second'])
  await wait(60_000)
  assert.equal(p.turns.length, 2)
  assert.equal(warn.mock.callCount(), 0)
  p.end()
})

test('with no answer for half a minute, it is said and logged once; asked again, the message goes', async () => {
  const p = await takenUp()
  assert.ok(send('go on'))
  assert.deepEqual(p.told, [{ pending: true }])
  await wait(29_500)
  assert.deepEqual(p.told, [{ pending: true }])
  await wait(60_000)
  assert.deepEqual(p.told.slice(1), [{ pending: true, stuck: true }])
  assert.equal(warn.mock.callCount(), 1)
  const before = p.reads.length
  codex.codexOpenAgain('s')
  assert.deepEqual([p.reads.length, p.told.at(-1)], [before + 1, { pending: true }])
  await p.answer(before)
  assert.deepEqual([p.turns, p.told.at(-1)], [['go on'], { pending: false }])
  p.end()
})

test('an answer after it was said still sends the message', async () => {
  const p = await takenUp()
  assert.ok(send('go on'))
  await wait(45_000)
  await p.answer(0)
  assert.deepEqual([p.turns, p.told.at(-1)], [['go on'], { pending: false }])
  p.end()
})

test('messages taken back are given as they were sent, and do not go when Codex answers after all', async () => {
  const p = await takenUp()
  const attachments = [{ path: '/work/notes.txt', image: false }]
  assert.ok(send('first') && codex.codexServerSend('s', 'look', attachments, 'composer'))
  assert.deepEqual(codex.codexTakeBackWaiting('s'), [], 'not while Codex may still answer')
  await wait(31_000)
  assert.deepEqual(codex.codexTakeBackWaiting('s'), [{ text: 'first', attachments: [] }, { text: 'look', attachments }])
  assert.deepEqual(p.told.at(-1), { pending: false })
  await p.answer(0)
  assert.deepEqual(p.turns, [])
  assert.ok(send('now'))
  await settled()
  assert.deepEqual(p.turns, ['now'])
  p.end()
})

test('a chat in a turn that is not known takes them once that ends', async () => {
  const p = await takenUp()
  assert.ok(send('go on'))
  await wait(5000)
  await p.answer(0, 'active')
  await wait(60_000)
  assert.deepEqual([p.turns, p.told], [[], [{ pending: true }]])
  const before = p.reads.length
  await p.endTurn('turn-before')
  await p.answer(before)
  assert.deepEqual(p.turns, ['go on'])
  p.end()
})

test('a turn that ends while Codex is asked, and is answered for as if it went on, is asked about again', async () => {
  const p = await takenUp()
  assert.ok(send('go on'))
  await p.endTurn('turn-before')
  await p.answer(0, 'active')
  assert.equal(p.reads.length, 2)
  await p.answer(1)
  assert.deepEqual(p.turns, ['go on'])
  p.end()
})

test('with no conversation kept to ask for, a message is refused and stays in the box', async () => {
  const p = await takenUp(null)
  assert.equal(send('go on'), false)
  p.end()
})

test('what the record says of the latest turn is told, though it can be read only a while later', async () => {
  let reached = false
  let asked = 0
  const p = await takenUp(THREAD, async () => (asked++, reached ? { model: 'recorded-model', effort: 'high', permission: 'read-only', codexNetwork: false } : null))
  await p.answer(0)
  assert.deepEqual(p.info(), {})
  reached = true
  await wait(1500)
  const { codexTurnOptions, ...said } = p.info()
  assert.deepEqual(said, { model: 'recorded-model', effort: 'high', permission: 'read-only', codexNetwork: false })
  assert.equal(codexTurnOptions?.now.model, 'recorded-model')
  // The mode is set with the model, which is known now.
  assert.deepEqual(codex.codexPlanMode('s', 'plan'), { enabled: true })
  await wait(120_000)
  assert.equal(asked, 2)
  p.end()
})

test('a record that cannot be read is asked for a few times, and not once the chat ended', async () => {
  let asked = 0
  const never = async () => (asked++, null)
  const p = await takenUp(THREAD, never)
  await wait(300_000)
  assert.equal(asked, 6)
  p.end()
  asked = 0
  const q = await takenUp(THREAD, never)
  q.end()
  await wait(300_000)
  assert.equal(asked, 1)
})

test('what waits for the next turn stays, whatever the record says', async () => {
  const p = await takenUp(THREAD, async () => ({ model: 'recorded-model', effort: 'low' }), { nextTurn: { now: { model: 'kept-model' }, turn: { model: 'chosen-model' } }, launch: { model: 'chosen-model' } })
  assert.equal(p.info().model, 'kept-model')
  assert.deepEqual(p.info().codexTurnOptions, { now: { model: 'kept-model', effort: undefined, speed: undefined }, next: { model: 'chosen-model', effort: undefined, speed: undefined } })
  p.end()
})
