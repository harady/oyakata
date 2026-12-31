import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCodexServerLine, type ClaudeTask } from '@oyakata/core'
import { CodexTasks } from './main/codexTasks.ts'

// Lines as codex-cli 0.173.0's app-server wrote them, cut down to the fields that matter.
const T = 'thread-main'
const AGENT = 'thread-agent'
const note = (method: string, params: Record<string, unknown>) => JSON.stringify({ method, params })
const command = (phase: 'started' | 'completed', id: string, extra: Record<string, unknown> = {}) =>
  note(`item/${phase}`, {
    threadId: T, turnId: 'u-1',
    item: {
      type: 'commandExecution', id, command: '"pwsh.exe" -Command \'ping -n 40 127.0.0.1\'', processId: '77930', source: 'unifiedExecStartup',
      status: phase === 'started' ? 'inProgress' : 'completed', commandActions: [{ type: 'unknown', command: 'ping -n 40 127.0.0.1' }],
      aggregatedOutput: null, exitCode: null, ...extra,
    },
  })
const output = (id: string, delta: string) => note('item/commandExecution/outputDelta', { threadId: T, turnId: 'u-1', itemId: id, delta })
const message = (threadId: string, id: string, text: string) => note('item/completed', { threadId, turnId: 'u-x', item: { type: 'agentMessage', id, text, phase: 'final_answer' } })
const subagent = (kind: string, threadId = T, agentThreadId = AGENT) =>
  note('item/started', { threadId, turnId: 'u-1', item: { type: 'subAgentActivity', id: `call-${kind}`, kind, agentThreadId, agentPath: '/root/hello' } })
const turn = (method: 'turn/started' | 'turn/completed', threadId: string, id: string, root: string, status = 'inProgress') =>
  note(method, { threadId, turn: { id, rootTurnId: root, status, error: null } })

function setUp() {
  const asked: { method: string; params: Record<string, unknown>; then: (result: unknown, error?: string) => void }[] = []
  const published: ClaudeTask[][] = []
  const clock = { now: 1_000_000 }
  const tasks = new CodexTasks((method, params, then) => asked.push({ method, params, then }), (list) => published.push(list), () => clock.now)
  tasks.setThread(T)
  let changed = false
  const feed = (...lines: string[]) => {
    changed = false
    for (const line of lines) for (const event of parseCodexServerLine(line)) if (tasks.accept(event)) changed = true
    return changed
  }
  return { tasks, asked, published, feed, clock }
}

test('a command Codex waits for is never a task', () => {
  const { tasks, feed } = setUp()
  assert.equal(feed(command('started', 'exec-1'), output('exec-1', 'hi'), command('completed', 'exec-1', { exitCode: 0, aggregatedOutput: 'hi' })), false)
  assert.equal(feed(turn('turn/completed', T, 'u-1', 'u-1', 'completed')), false)
  assert.deepEqual(tasks.list(), [])
})

test('a command left running once the conversation goes on is listed, with its output, until it ends', () => {
  const { tasks, feed, clock } = setUp()
  feed(command('started', 'exec-1'), output('exec-1', 'Pinging'))
  clock.now += 10_000
  assert.equal(feed(note('item/started', { threadId: T, turnId: 'u-1', item: { type: 'agentMessage', id: 'msg-1', text: '' } })), true)
  assert.deepEqual(tasks.list(), [{ id: 'exec-1', kind: 'shell', description: 'ping -n 40 127.0.0.1', status: 'running', output: '', hasShellOutput: true }])
  feed(output('exec-1', ' 127.0.0.1'))
  assert.equal(tasks.shellOutput('exec-1'), 'Pinging 127.0.0.1')
  assert.equal(feed(command('completed', 'exec-1', { status: 'completed', exitCode: 0, aggregatedOutput: 'all of it' })), true)
  assert.equal(tasks.list()[0]?.status, 'completed')
  assert.equal(tasks.shellOutput('exec-1'), 'all of it')
})

test('commands run together, and waited for together, are never tasks', () => {
  // As codex-cli 0.173.0 ran two at once: started 10 ms apart, both ended before it went on.
  const { tasks, feed, clock } = setUp()
  feed(command('started', 'exec-1'))
  clock.now += 10
  assert.equal(feed(command('started', 'exec-2', { processId: '66445' })), false)
  clock.now += 7000
  feed(command('completed', 'exec-2', { exitCode: 0 }), command('completed', 'exec-1', { exitCode: 0 }))
  feed(note('item/started', { threadId: T, turnId: 'u-1', item: { type: 'agentMessage', id: 'msg-1', text: '' } }), turn('turn/completed', T, 'u-1', 'u-1', 'completed'))
  assert.deepEqual(tasks.list(), [])
})

test('a command still running when the turn ends is listed; one that failed says so', () => {
  const { tasks, feed } = setUp()
  feed(command('started', 'exec-1'))
  assert.equal(feed(turn('turn/completed', T, 'u-1', 'u-1', 'completed')), true)
  feed(command('completed', 'exec-1', { status: 'completed', exitCode: 1 }))
  assert.equal(tasks.list()[0]?.status, 'failed')
})

test('only commands of its own conversation that can go on running', () => {
  const { tasks, feed } = setUp()
  feed(command('started', 'exec-1', { processId: null }), command('started', 'exec-2', { source: 'agent' }))
  feed(note('item/started', { threadId: AGENT, turnId: 'a-1', item: { type: 'commandExecution', id: 'exec-3', processId: '5', source: 'unifiedExecStartup', status: 'inProgress', commandActions: [] } }))
  feed(turn('turn/completed', AGENT, 'a-1', 'u-1', 'completed'), turn('turn/completed', T, 'u-1', 'u-1', 'completed'))
  assert.deepEqual(tasks.list(), [])
})

test('a subagent is listed from its start to its end, with what it wrote', () => {
  const { tasks, feed } = setUp()
  assert.equal(feed(subagent('started')), true)
  assert.deepEqual(tasks.list(), [{ id: AGENT, kind: 'agent', description: 'hello', status: 'running', output: '' }])
  feed(turn('turn/started', AGENT, 'a-1', 'u-1'))
  assert.equal(feed(message(AGENT, 'msg-2', 'hello')), true)
  assert.equal(feed(message('another', 'msg-3', 'not its')), false)
  assert.equal(feed(subagent('completed')), true)
  assert.deepEqual(tasks.list(), [{ id: AGENT, kind: 'agent', description: 'hello', status: 'completed', output: 'hello' }])
  assert.equal(feed(subagent('completed')), false)
})

test('an agent started by an agent of its own is listed too, not one of another conversation', () => {
  const { tasks, feed } = setUp()
  feed(subagent('started'))
  assert.equal(feed(subagent('started', AGENT, 'thread-grandchild')), true)
  assert.equal(feed(subagent('started', 'elsewhere', 'thread-other')), false)
  assert.deepEqual(tasks.list().map((t) => t.id), ['thread-grandchild', AGENT])
})

test('stops a command by its process, and an agent by its turn', async () => {
  const { tasks, asked, published, feed, clock } = setUp()
  feed(command('started', 'exec-1'))
  clock.now += 10_000
  feed(subagent('started'), turn('turn/started', AGENT, 'a-1', 'u-1'))
  const stopping = tasks.stop('exec-1')
  assert.deepEqual([asked[0]?.method, asked[0]?.params], ['thread/backgroundTerminals/terminate', { threadId: T, processId: '77930' }])
  assert.equal(await tasks.stop('exec-1'), false, 'asked once')
  asked[0]!.then({ terminated: true })
  assert.equal(await stopping, true)
  assert.equal(published.at(-1)?.find((t) => t.id === 'exec-1')?.status, 'stopped')
  // Its item ends as failed once stopped: it stays stopped.
  feed(command('completed', 'exec-1', { status: 'failed', exitCode: 1 }))
  assert.equal(tasks.list().find((t) => t.id === 'exec-1')?.status, 'stopped')

  const agent = tasks.stop(AGENT)
  assert.deepEqual([asked[1]?.method, asked[1]?.params], ['turn/interrupt', { threadId: AGENT, turnId: 'a-1' }])
  asked[1]!.then(undefined, 'No turn')
  assert.equal(await agent, false)
  assert.equal(tasks.list().find((t) => t.id === AGENT)?.status, 'running')
})

test('an agent between turns cannot be stopped', async () => {
  const { tasks, asked, feed } = setUp()
  feed(subagent('started'), turn('turn/started', AGENT, 'a-1', 'u-1'), turn('turn/completed', AGENT, 'a-1', 'u-1', 'completed'))
  assert.equal(await tasks.stop(AGENT), false)
  assert.equal(asked.length, 0)
})

test('taken up, the commands it left running are asked for', () => {
  const { tasks, asked, published } = setUp()
  tasks.recover()
  assert.deepEqual([asked[0]?.method, asked[0]?.params], ['thread/backgroundTerminals/list', { threadId: T }])
  asked[0]!.then({ data: [{ itemId: 'exec-9', processId: '12', command: 'npm run dev' }, { itemId: 'bad id!', processId: '1', command: 'x' }], nextCursor: null })
  assert.deepEqual(published.at(-1), [{ id: 'exec-9', kind: 'shell', description: 'npm run dev', status: 'running', output: '', hasShellOutput: true }])
})

test('another conversation, or the end of the process, clears the list', () => {
  const { tasks, published, feed } = setUp()
  feed(subagent('started'))
  tasks.setThread('thread-new')
  assert.deepEqual(published.at(-1), [])
  feed(subagent('started', 'thread-new'))
  tasks.end()
  assert.deepEqual(published.at(-1), [])
  assert.deepEqual(tasks.list(), [])
})

test('a command still running shows what it printed so far, of this conversation only, until it ends', () => {
  const { tasks, feed } = setUp()
  feed(command('started', 'exec-a', { source: 'agent', processId: null }), output('exec-a', 'Compiling 1 of 3\n'), output('exec-a', 'Compiling 2 of 3\n'))
  assert.equal(tasks.liveOutput('exec-a'), 'Compiling 1 of 3\nCompiling 2 of 3\n')
  // Output of another conversation's command is not kept.
  feed(note('item/commandExecution/outputDelta', { threadId: AGENT, turnId: 'u-x', itemId: 'exec-b', delta: 'not this one' }))
  assert.equal(tasks.liveOutput('exec-b'), null)
  feed(command('completed', 'exec-a', { source: 'agent', processId: null, exitCode: 0, aggregatedOutput: 'done' }))
  assert.equal(tasks.liveOutput('exec-a'), null)
  // Another conversation shown: nothing of the one before.
  feed(command('started', 'exec-c', { source: 'agent', processId: null }), output('exec-c', 'tick'))
  tasks.setThread('thread-next')
  assert.equal(tasks.liveOutput('exec-c'), null)
})
