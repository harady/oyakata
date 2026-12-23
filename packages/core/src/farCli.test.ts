import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CLI_HELP, FAR_CLI_HELP, FAR_CLI_REFUSED, farCliArgs, gridLayout, machineKey, SESSION_SEND_MESSAGE_MAX, stateOnMachine, type AppState, type Session } from './index.ts'

const asked = (...args: string[]) => farCliArgs(args)
const refused = (...args: string[]) => {
  const answer = asked(...args)
  assert.ok('ok' in answer && !answer.ok, args.join(' '))
  return (answer as { message: string }).message
}

test('a session on another machine may rename itself, say what it does, see the status, and list, read and send', () => {
  for (const args of [
    ['session', 'rename', 'Docs'],
    ['session', 'note', 'Reading the logs'],
    ['session', 'note', '--clear'],
    ['status'],
    ['status', '--json'],
    ['session', 'list'],
    ['session', 'list', '--json'],
    ['session', 'read', 'api', '--last', '2'],
    ['session', 'send', '--to', 'api', 'The tests pass'],
    ['session', 'send', '--to', 'api', '--wait', '--message', 'Go on'],
  ]) {
    const answer = asked(...args)
    assert.ok('request' in answer, args.join(' '))
  }
})

test('any other command from another machine is refused, by a list of those it may give', () => {
  for (const args of [
    ['session', 'rename', '--session', 'api', 'Other'],
    ['session', 'new', '--agent', 'claude'],
    ['session', 'watch', 'api'],
    ['session', 'compact', 'api'],
    ['session', 'send', '--to', 'api', '--file', '/etc/passwd'],
    ['workbench', 'list'],
    ['workbench', 'rename', 'Mine'],
    ['workbench', 'new', '--name', 'Mine'],
    ['terminal', 'list'],
    ['terminal', 'read', 'api'],
    ['open', 'notes.md'],
    ['ask', 'codex', 'hi'],
    ['secret', 'request', '--label', 'Key'],
    ['browser', 'open', 'https://example.com'],
    ['schedule', 'list'],
    ['item', 'list'],
    ['pr', 'list'],
    ['search', 'deploy'],
    ['repo', 'list'],
    ['worktree', 'list'],
    ['agent', 'installed'],
    ['file', 'list'],
    ['debug', 'profile'],
  ]) {
    assert.equal(refused(...args), FAR_CLI_REFUSED, args.join(' '))
  }
})

test('its help lists only what it may, and so does the answer to a command not known', () => {
  for (const args of [[], ['help'], ['session', '--help']]) {
    const answer = asked(...args) as { ok: boolean; message: string }
    assert.equal(answer.ok, true)
    assert.equal(answer.message, FAR_CLI_HELP)
  }
  // A command it does not have at all: refused as any other.
  assert.equal(refused('nonsense'), FAR_CLI_REFUSED)
  // One of its own, given wrongly: the answer shows its own help, not the whole of it.
  const wrong = refused('session', 'rename')
  assert.ok(!wrong.includes(CLI_HELP))
  const unknown = refused('session', 'list', '--all')
  assert.ok(!unknown.includes(CLI_HELP), unknown)
})

test('what comes from another machine is cut to length, and loses its control characters', () => {
  const answer = asked('session', 'send', '--to', 'api', `a\x1b]0;title\x07b\r\nc\td\u009b${'x'.repeat(SESSION_SEND_MESSAGE_MAX * 2)}`)
  assert.ok('request' in answer)
  const message = (answer.request as { message: string }).message
  assert.ok(message.startsWith('a]0;titleb\nc\tdx'), JSON.stringify(message.slice(0, 20)))
  assert.ok(message.length <= SESSION_SEND_MESSAGE_MAX)
  assert.ok(answer.args.every((word) => !/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(word)))
  // Not text at all: refused.
  assert.equal((farCliArgs([1]) as { ok: boolean }).ok, false)
})

test('a session on another machine sees only the sessions there, and the workbenches showing one', () => {
  const session = (id: string, cwd: string): Session => ({ id, vendor: 'claude', cwd, title: id, createdAt: 1 })
  const state: AppState = {
    version: 2,
    sessions: [session('here', '/work/here'), session('far1', 'ssh://box/home/a'), session('far2', 'ssh://box/srv/b'), session('wsl', 'wsl://Ubuntu/home/a'), session('other', 'ssh://other/home/a')],
    workbenches: [
      { id: 'w1', name: 'Mine', layout: gridLayout(1, 1, ['here']) },
      { id: 'w2', name: 'Box', layout: gridLayout(1, 2, ['far1', 'here']) },
    ],
    activeWorkbenchId: 'w1',
  }
  const seen = stateOnMachine(state, machineKey('ssh://box/home/a')!)
  assert.deepEqual(seen.sessions.map((s) => s.id), ['far1', 'far2'])
  assert.deepEqual(seen.workbenches.map((w) => w.id), ['w2'])
  assert.deepEqual(stateOnMachine(state, machineKey('wsl://Ubuntu/x')!).sessions.map((s) => s.id), ['wsl'])
})
