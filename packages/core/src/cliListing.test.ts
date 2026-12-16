import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appStatusText, gridLayout, parseCliArgs, sessionListJson, workbenchListText, type AppState, type Session } from './index.ts'

const session = (id: string, title: string, more: Partial<Session> = {}): Session => ({ id, vendor: 'claude', cwd: `/work/${id}`, title, createdAt: 1, ...more })
const state = (sessions: Session[]): AppState => ({ version: 2, sessions, workbenches: [], activeWorkbenchId: '' })

test('session list, workbench list and status take only --json', () => {
  assert.deepEqual(parseCliArgs(['session', 'list']), { kind: 'session-list' })
  assert.deepEqual(parseCliArgs(['session', 'list', '--json']), { kind: 'session-list', json: true })
  assert.deepEqual(parseCliArgs(['workbench', 'list']), { kind: 'session-list', what: 'workbenches' })
  assert.deepEqual(parseCliArgs(['workbench', 'list', '--json']), { kind: 'session-list', what: 'workbenches', json: true })
  assert.deepEqual(parseCliArgs(['status']), { kind: 'session-list', what: 'status' })
  assert.deepEqual(parseCliArgs(['status', '--json']), { kind: 'session-list', what: 'status', json: true })
  for (const args of [['session', 'list', 'x'], ['workbench', 'list', '--all'], ['status', 'now'], ['status', '--json', '--json']]) {
    const answer = parseCliArgs(args) as { ok?: boolean; message?: string }
    assert.equal(answer.ok, false, args.join(' '))
    assert.match(answer.message!, /^oyakata: /)
  }
})

test('inventory commands accept only a single optional --json', () => {
  for (const [target, action, what] of [
    ['repo', 'list', 'repos'],
    ['worktree', 'ps', 'worktrees'],
    ['terminal', 'list', 'terminals'],
    ['agent', 'installed', 'agents'],
  ]) {
    const args = [target, action]
    assert.deepEqual(parseCliArgs(args), { kind: 'inventory', what, json: false })
    assert.deepEqual(parseCliArgs([...args, '--json']), { kind: 'inventory', what, json: true })
    assert.deepEqual(parseCliArgs([...args, 'extra']), { ok: false, message: `oyakata: ${target} ${action} takes only --json` })
    assert.deepEqual(parseCliArgs([...args, '--json', '--json']), { ok: false, message: 'oyakata: give --json once' })
  }
})

test('reference list defaults to the current checkout and validates selectors', () => {
  assert.deepEqual(parseCliArgs(['reference', 'list']), { kind: 'inventory', what: 'references', selector: 'current', json: false })
  assert.deepEqual(parseCliArgs(['reference', 'list', '--json', '--worktree', 'branch:docs']),
    { kind: 'inventory', what: 'references', selector: 'branch:docs', json: true })
  for (const rest of [['--worktree', 'other'], ['--json', '--json'], ['--worktree'], ['--all']]) {
    const result = parseCliArgs(['reference', 'list', ...rest])
    assert.ok('ok' in result && result.ok === false, rest.join(' '))
  }
})

test('session list --json gives each session as a field a script can read', () => {
  const s = state([session('s_me', 'Me', { note: 'Fixing' }), session('s_sh', 'Logs', { vendor: 'shell' }), session('s_old', 'Old', { archived: true })])
  const rows = JSON.parse(sessionListJson(s, 's_me', (id) => (id === 's_me' ? 'working' : undefined)))
  assert.deepEqual(rows, [
    { id: 's_me', name: 'Me', agent: 'claude', status: 'working', folder: '/work/s_me', note: 'Fixing', self: true, canReceive: true },
    { id: 's_sh', name: 'Logs', agent: 'shell', status: 'not-started', folder: '/work/s_sh', self: false, canReceive: false },
  ])
})

test('workbench list says which is on screen and what each one shows', () => {
  const s: AppState = {
    ...state([session('s_a', 'A'), session('s_b', 'B'), session('s_old', 'Old', { archived: true })]),
    workbenches: [
      { id: 'w1', name: 'Main', layout: gridLayout(1, 2, ['s_a', 's_old']) },
      { id: 'w2', name: 'Docs', layout: gridLayout(1, 1, ['s_b']), asleep: true },
    ],
    activeWorkbenchId: 'w1',
  }
  const lines = workbenchListText(s, false).split('\n')
  assert.equal(lines[0], '2 workbenches')
  assert.equal(lines[1], '* "Main"  1 session  w1  (on screen)')
  assert.equal(lines[2], '      "A"  Claude')
  assert.equal(lines[3], '  "Docs"  1 session  w2  (asleep)')
  const rows = JSON.parse(workbenchListText(s, true))
  assert.deepEqual(rows[1], { id: 'w2', name: 'Docs', active: false, asleep: true, sessions: [{ id: 's_b', name: 'B', agent: 'claude' }] })
  // What open windows show decides it, not the kept active one: two windows, then none.
  const two = JSON.parse(workbenchListText(s, true, ['w1', 'w2']))
  assert.deepEqual(two.map((r: { active: boolean }) => r.active), [true, true])
  const none = JSON.parse(workbenchListText(s, true, []))
  assert.deepEqual(none.map((r: { active: boolean }) => r.active), [false, false])
  const other = workbenchListText(s, false, ['w2']).split('\n')
  assert.equal(other[1], '  "Main"  1 session  w1')
  assert.match(other[3]!, /^\* "Docs"  1 session  w2  \(on screen; asleep\)$/)
})

test('status says the app answers, and counts the sessions by state', () => {
  const s = state([session('s_a', 'A'), session('s_b', 'B'), session('s_c', 'C')])
  const status = (id: string) => (id === 's_c' ? undefined : ('working' as const))
  assert.equal(appStatusText(s, status, false), 'Oyakata is running: 3 sessions (2 working, 1 not started) in 0 workbenches')
  assert.deepEqual(JSON.parse(appStatusText(s, status, true)), { running: true, sessions: 3, workbenches: 0, status: { working: 2, 'not-started': 1 } })
})

test('terminal read takes a name and a number of lines', () => {
  assert.deepEqual(parseCliArgs(['terminal', 'read', 'Dev', 'server']), { kind: 'terminal-read', name: 'Dev server', lines: 120 })
  assert.deepEqual(parseCliArgs(['terminal', 'read', 's_1', '--lines', '30']), { kind: 'terminal-read', name: 's_1', lines: 30 })
  for (const bad of [[], ['a', '--lines', '0'], ['a', '--lines', '2001'], ['a', '--lines', 'x'], ['a', '--last', '2']]) assert.equal('ok' in parseCliArgs(['terminal', 'read', ...bad]), true, bad.join(' '))
})
