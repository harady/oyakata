// What is queued in a Codex chat outlives its process and the app. The chat's code
// (main/codexAppServerSessions.ts) and what keeps the queue are the real ones; Codex is a stand-in
// that answers what it is asked, and is told here when a turn ends.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt({
  './appState': `export const sessionAccountFolder = () => undefined`,
  './bots': `export const botOfSession = () => undefined`,
  './givenFolders': `export const givenFoldersOf = () => []`,
  './worktrees': `export const sameFolder = (a, b) => a === b`,
})
const codex = await import('./main/codexAppServerSessions.ts')
const queues = await import('./main/queuedMessages.ts')
const { sentOnceOpen } = await import('./main/sentOnceOpen.ts')

const dir = mkdtempSync(join(tmpdir(), 'oyakata-codex-queue-'))
const file = join(dir, 'queued-messages.json')
after(() => rmSync(dir, { recursive: true, force: true }))
const kept = () => (JSON.parse(readFileSync(file, 'utf8'))['codex:s'] as { messages: { text: string }[] } | undefined)?.messages.map((m) => m.text)
const settled = () => new Promise((done) => setTimeout(done, 5))

const THREAD = 'thread-1'
/** What the conversation's turns were started with, by whichever process. */
const turns: string[] = []
beforeEach(() => {
  turns.length = 0
  rmSync(file, { force: true })
  queues.startQueuedMessages(file, () => true)
})

/** A Codex process, and the app that has it. `turn`: the one it is in. */
function process(turn: string | null = null) {
  let n = turn ? 1 : 0
  /** The steers not yet answered, the oldest first. */
  const steerIds: number[] = []
  let refuseNextStart = false
  let data: (line: string, again?: boolean) => void = () => {}
  const say = (o: unknown) => data(JSON.stringify(o) + '\n')
  const terminal = {
    write(line: string) {
      const m = JSON.parse(line)
      queueMicrotask(() => {
        if (m.method === 'initialize') say({ id: m.id, result: { userAgent: 'stand-in/0.173.0' } })
        else if (m.method === 'thread/start' || m.method === 'thread/resume') say({ id: m.id, result: { thread: { id: THREAD, cwd: '/work' }, model: 'plain' } })
        else if (m.method === 'thread/read') say({ id: m.id, result: { thread: { id: THREAD, cwd: '/work', status: { type: turn ? 'active' : 'idle' } } } })
        else if (m.method === 'turn/start') {
          if (refuseNextStart) {
            refuseNextStart = false
            return say({ id: m.id, error: { message: 'Could not start' } })
          }
          turns.push(m.params.input.map((x: { text?: string; path?: string }) => x.text ?? x.path).join(' '))
          turn = `turn-${++n}`
          say({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
          say({ method: 'turn/started', params: { threadId: THREAD, turn: { id: turn, status: 'inProgress' } } })
        } else if (m.method === 'turn/steer') steerIds.push(m.id)
        else if (m.id !== undefined && m.method) say({ id: m.id, result: {} })
      })
    },
    approvalAnswered() {},
  }
  const started = { method: 'turn/started', params: { threadId: THREAD, turn: { id: 'turn-1', status: 'inProgress' } } }
  const ended = (id: string | null, status: string) => ({ method: 'turn/completed', params: { threadId: THREAD, turn: { id, status, error: null } } })
  return {
    /** The app has it: started by it, or taken up as it ran on, with what it printed lately. */
    async attach(how: 'start' | { lately: 'in a turn' | 'completed' | 'failed' | 'nothing' }) {
      data = codex.codexServerStarted('s', terminal as never, () => {}, how === 'start' ? ({ cwd: '/work', version: '1', resume: undefined } as never) : null, () => {}, () => {}, (m) => assert.fail(m), () => undefined, () => {}, how === 'start' ? undefined : { id: THREAD, cwd: '/work' })
      if (how !== 'start') data([...(how.lately === 'nothing' ? [] : [started]), ...(how.lately === 'completed' || how.lately === 'failed' ? [ended('turn-1', how.lately)] : [])].map((o) => JSON.stringify(o) + '\n').join(''), true)
      await settled()
    },
    async endTurn(status = 'completed') {
      const id = turn
      turn = null
      say(ended(id, status))
      await settled()
    },
    refuseStart: () => { refuseNextStart = true },
    startStillPending: () => refuseNextStart,
    async answerSteer(taken: boolean) {
      const id = steerIds.shift()
      assert.notEqual(id, undefined)
      say({ id, ...(taken ? { result: {} } : { error: { message: 'Turn ended' } }) })
      await settled()
    },
    end: () => codex.codexServerEnded('s', terminal as never),
  }
}
const add = (text: string, attachments: { path: string; image: boolean }[] = []) => codex.editCodexFollowUp('s', { kind: 'add', text, attachments })
const shown = () => codex.codexFollowUps('s')
/** The app is closed and opened again: what it knows is what the file has. */
const appAgain = () => queues.startQueuedMessages(file, () => true)

/** A chat in a turn, with two queued. */
async function inTurn() {
  const p = process()
  await p.attach('start')
  codex.codexServerSend('s', 'first', [], 'composer')
  await settled()
  assert.ok(add('then this'))
  assert.ok(add('and this'))
  assert.deepEqual([turns, kept()], [['first'], ['then this', 'and this']])
  return p
}

test('a steer refused after a completed turn goes first without another click', async () => {
  const p = await inTurn()
  assert.ok(codex.editCodexFollowUp('s', { kind: 'send', id: shown()[0]!.id }))
  await p.endTurn()
  assert.deepEqual(turns, ['first'])
  await p.answerSteer(false)
  assert.deepEqual([turns, kept()], [['first', 'then this'], ['and this']])
  await p.endTurn()
  assert.deepEqual([turns, kept()], [['first', 'then this', 'and this'], undefined])
  p.end()
})

for (const [pressed, which] of [['the first then the second', [0, 1]], ['the second then the first', [1, 0]]] as const) {
  test(`two steers both refused, ${pressed}, keep the order they were queued in`, async () => {
    const p = await inTurn()
    assert.ok(add('and last'))
    const ids = shown().map(({ id }) => id)
    for (const at of which) assert.ok(codex.editCodexFollowUp('s', { kind: 'send', id: ids[at]! }))
    await p.endTurn()
    await p.answerSteer(false)
    await p.answerSteer(false)
    assert.deepEqual([turns, kept()], [['first', 'then this'], ['and this', 'and last']])
    await p.endTurn()
    await p.endTurn()
    assert.deepEqual([turns, kept()], [['first', 'then this', 'and this', 'and last'], undefined])
    p.end()
  })
}

test('a refused steer goes back ahead of what was queued while it was on its way', async () => {
  const p = await inTurn()
  assert.ok(codex.editCodexFollowUp('s', { kind: 'send', id: shown()[1]!.id }))
  assert.ok(add('added since'))
  await settled()
  await p.answerSteer(false)
  assert.deepEqual(kept(), ['then this', 'and this', 'added since'])
  p.end()
})

test('a steer refused once is placed by where the person has put it since', async () => {
  const p = await inTurn()
  assert.ok(codex.editCodexFollowUp('s', { kind: 'send', id: shown()[0]!.id }))
  await settled()
  await p.answerSteer(false)
  // Refused while the turn goes on, it is queued again; the person moves it below the other.
  assert.ok(codex.editCodexFollowUp('s', { kind: 'move', id: shown()[0]!.id, by: 1 }))
  assert.ok(codex.editCodexFollowUp('s', { kind: 'send', id: shown()[0]!.id }))
  await settled()
  await p.answerSteer(false)
  assert.deepEqual(kept(), ['and this', 'then this'])
  p.end()
})

for (const status of ['failed', 'interrupted']) {
  test(`a refused steer leaves both messages queued when the turn ended as ${status}`, async () => {
    const p = await inTurn()
    assert.ok(codex.editCodexFollowUp('s', { kind: 'send', id: shown()[0]!.id }))
    await p.endTurn(status)
    await p.answerSteer(false)
    assert.deepEqual([turns, kept()], [['first'], ['then this', 'and this']])
    p.end()
  })
}

test('a refused turn start after a late steer refusal does not retry itself', async () => {
  const p = await inTurn()
  assert.ok(codex.editCodexFollowUp('s', { kind: 'send', id: shown()[0]!.id }))
  await p.endTurn()
  p.refuseStart()
  await p.answerSteer(false)
  assert.equal(p.startStillPending(), false)
  assert.deepEqual([turns, kept()], [['first'], ['then this', 'and this']])
  p.end()
})

test('a direct steer refused after the turn ends starts before the waiting follow-ups', async () => {
  const p = await inTurn()
  assert.ok(codex.codexServerSend('s', 'now', [], 'composer'))
  await p.endTurn()
  await p.answerSteer(false)
  assert.deepEqual([turns, kept()], [['first', 'now'], ['then this', 'and this']])
  await p.endTurn()
  assert.deepEqual(turns, ['first', 'now', 'then this'])
  p.end()
})

test('a follow-up that was taken is not remembered, into the turn or as the next one', async () => {
  const p = await inTurn()
  for (let i = 0; i < 5; i++) {
    assert.ok(add(`later ${i}`))
    assert.ok(codex.editCodexFollowUp('s', { kind: 'send', id: shown()[0]!.id }))
    await settled()
    await p.answerSteer(true)
  }
  assert.equal(codex.codexFollowUpsOnTheirWay('s'), 0)
  // The turn over, those that wait start turns of their own.
  await p.endTurn()
  await p.endTurn()
  assert.deepEqual([turns, kept()], [['first', 'later 3', 'later 4'], undefined])
  assert.equal(codex.codexFollowUpsOnTheirWay('s'), 0)
  p.end()
})

test('a late acceptance lets the next queued message start exactly once', async () => {
  const p = await inTurn()
  assert.ok(codex.editCodexFollowUp('s', { kind: 'send', id: shown()[0]!.id }))
  await p.endTurn()
  assert.deepEqual(turns, ['first'])
  await p.answerSteer(true)
  assert.deepEqual([turns, kept()], [['first', 'and this'], undefined])
  p.end()
})

test('closed with its sessions, the app has them wait for the person, and sends the rest as each turn ends', async () => {
  const before = await inTurn()
  before.end()
  assert.deepEqual(kept(), ['then this', 'and this'])
  appAgain()
  const p = process()
  await p.attach('start')
  assert.deepEqual(shown().map((f) => [f.text, f.closed]), [['then this', true], ['and this', true]])
  assert.deepEqual(turns, ['first'])
  assert.ok(codex.editCodexFollowUp('s', { kind: 'send', id: shown()[0]!.id }))
  await settled()
  assert.deepEqual([turns.slice(1), shown().map((f) => [f.text, f.closed]), kept()], [['then this'], [['and this', undefined]], ['and this']])
  await p.endTurn()
  assert.deepEqual([turns.slice(1), kept()], [['then this', 'and this'], undefined])
  p.end()
})

test('they go after the next turn the person has, too', async () => {
  ;(await inTurn()).end()
  appAgain()
  const p = process()
  await p.attach('start')
  codex.codexServerSend('s', 'go on', [], 'composer')
  await settled()
  assert.ok(shown().length === 2 && shown().every((f) => !f.closed))
  await p.endTurn()
  await p.endTurn()
  assert.deepEqual(turns.slice(1), ['go on', 'then this', 'and this'])
  p.end()
})

test('a chat that ran on in its turn has them go as it ends', async () => {
  await inTurn()
  appAgain()
  const p = process('turn-1')
  await p.attach({ lately: 'in a turn' })
  assert.ok(shown().length === 2 && shown().every((f) => !f.closed))
  assert.deepEqual(turns, ['first'])
  await p.endTurn()
  await p.endTurn()
  assert.deepEqual(turns, ['first', 'then this', 'and this'])
  p.end()
})

test('a turn that ended well while the app was away has them go at once; any other end waits for the person', async () => {
  for (const [lately, sent] of [['completed', 1], ['failed', 0], ['nothing', 0]] as const) {
    turns.length = 0
    await inTurn()
    appAgain()
    const p = process()
    await p.attach({ lately })
    assert.equal(turns.length - 1, sent, lately)
    assert.equal(shown().every((f) => f.closed), !sent, lately)
    assert.deepEqual(kept(), sent ? ['and this'] : ['then this', 'and this'])
    for (const f of shown()) codex.editCodexFollowUp('s', { kind: 'delete', id: f.id })
    p.end()
  }
})

test('a chat started again in the same app has them still, with none sent unasked', async () => {
  ;(await inTurn()).end()
  const p = process()
  await p.attach('start')
  assert.deepEqual(shown().map((f) => [f.text, f.closed]), [['then this', undefined], ['and this', undefined]])
  assert.deepEqual(turns, ['first'])
  p.end()
})

test('one whose file is gone keeps them all back, and goes without it when the person says so', async () => {
  const [here, away] = [join(dir, 'here.png'), join(dir, 'away.png')]
  for (const f of [here, away]) writeFileSync(f, 'x')
  const before = process()
  await before.attach('start')
  codex.codexServerSend('s', 'first', [], 'composer')
  await settled()
  add('', [{ path: away, image: true }])
  add('look', [{ path: here, image: true }, { path: away, image: true }])
  assert.ok(queues.queuedFile(away))
  rmSync(away)
  appAgain()
  const p = process('turn-1')
  await p.attach({ lately: 'in a turn' })
  assert.deepEqual(shown().map((f) => f.gone), [[away], [away]])
  await p.endTurn()
  assert.deepEqual(turns, ['first'])
  assert.ok(codex.editCodexFollowUp('s', { kind: 'send', id: shown()[0]!.id }))
  await settled()
  assert.equal(turns.length, 2)
  assert.ok(turns[1]!.includes('look') && turns[1]!.includes('here.png') && !turns[1]!.includes('away.png'), turns[1]!)
  assert.equal(kept(), undefined)
  p.end()
})

test('nothing is kept of a session that is removed, and no page takes what a Codex chat waits with', async () => {
  queues.queuedSessionsListed(['s'])
  const p = await inTurn()
  p.end()
  appAgain()
  assert.deepEqual(queues.takeQueued(['s'], 1, true), {})
  queues.queuedSessionsListed([])
  assert.equal(kept(), undefined)
})

test('a message waiting for a conversation to open is said not to be sent when Codex is started again first', async () => {
  const before = process()
  const again = process()
  const opening = before.attach('start')
  const sent = sentOnceOpen(5000, (kept) => codex.codexServerSend('s', 'yes, publish', [], 'answer', undefined, kept))
  const restarted = again.attach('start')
  assert.equal(await Promise.race([sent, new Promise((done) => setTimeout(done, 100, 'not told'))]), false)
  await Promise.all([opening, restarted])
  assert.deepEqual(turns, [])
})
