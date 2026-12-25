import assert from 'node:assert/strict'
import test from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { forgetQuiet, noteChatOutput, noteHookMoved, noteMoved, noteTerminalMoved, quietNow, startQuiet } = await import('./main/quietSessions.ts')

const MINUTE = 60_000

test('an agent at work that does not move is told of after half an hour, and no more once it moves', ({ mock }) => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000 })
  let atWork = ['chat', 'command', 'tui', 'hooked', 'plain']
  const told: string[] = []
  startQuiet(() => atWork, (quiet) => told.push([...quiet].map(([id, n]) => `${id} ${n}`).join(', ')))
  const minutes = (n: number, each = () => {}) => {
    for (let i = 0; i < n; i++) {
      mock.timers.tick(MINUTE)
      each()
    }
  }
  noteHookMoved('hooked', 'PreToolUse')
  const signs = () => {
    // It says things all along.
    noteChatOutput('chat', '{"type":"stream_event","event":{}}\n')
    // Only signs of life: a command still runs, an answer to the app's own question, the plan's limits, the rest of a cut line.
    noteChatOutput('command', '{"type":"tool_progress","tool_use_id":"a","elapsed_time_seconds":30}\n{"type":"control_response","response":{}}\n')
    noteChatOutput('command', '{"id":7,"result":{}}\n{"jsonrpc":"2.0","id":"x","error":{}}\n{"method":"account/rateLimits/updated","params":{}}\n":1}\n')
    // Terminals print all along: one whose hooks tell of its tools has not moved for that.
    noteTerminalMoved('hooked')
    noteTerminalMoved('plain')
  }
  minutes(30, signs)
  assert.deepEqual(told, [], 'the first minute may not have been a whole one')
  minutes(1, signs)
  assert.deepEqual(told.splice(0), ['command 30, tui 30, hooked 30'])
  assert.deepEqual([...quietNow().keys()], ['command', 'tui', 'hooked'])

  noteChatOutput('command', '{"type":"assistant","message":{}}\n')
  noteHookMoved('hooked', 'PostToolUse')
  assert.deepEqual(told.splice(0), ['tui 30, hooked 30', 'tui 30'], 'said at once')

  // The computer sleeps for three hours: only the time it was awake counts.
  mock.timers.setTime(Date.now() + 180 * MINUTE)
  told.length = 0
  minutes(1, signs)
  assert.ok(quietNow().get('tui')! <= 32, String(quietNow().get('tui')))

  // Its status changed, it is at rest, or it is gone.
  noteMoved('tui')
  assert.equal(quietNow().size, 0)
  minutes(40, signs)
  assert.deepEqual([...quietNow().keys()].sort(), ['command', 'hooked', 'tui'])
  atWork = ['command', 'hooked']
  minutes(1, signs)
  assert.equal(quietNow().has('tui'), false)
  forgetQuiet('command')
  assert.deepEqual([...quietNow().keys()], ['hooked'])
})

test('a Codex chat moves with what it says of its turn', ({ mock }) => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000 })
  startQuiet(() => ['codex'], () => {})
  for (let i = 0; i < 40; i++) mock.timers.tick(MINUTE)
  assert.equal(quietNow().has('codex'), true)
  noteChatOutput('codex', '{"method":"item/agentMessage/delta","params":{}}\n')
  assert.equal(quietNow().has('codex'), false)
})
