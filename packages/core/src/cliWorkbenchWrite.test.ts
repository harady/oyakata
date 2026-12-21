import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyCliRequest, findWorkbench, parseCliArgs, sessionSendPermission, sessionsInLayout, type AppState, type Session, type Workbench } from './index.ts'
import { gridLayout } from './layout.ts'

const session = (id: string, title: string, more: Partial<Session> = {}): Session => ({ id, vendor: 'claude', cwd: `/work/${id}`, title, createdAt: 1, ...more })
const bench = (id: string, name: string, shown: (string | null)[] = []): Workbench => ({ id, name, layout: gridLayout(2, 1, shown), color: 'blue' }) as Workbench
const state = (): AppState => ({
  version: 2,
  sessions: [session('s_a', 'Lead'), session('s_b', 'Docs'), session('s_c', 'Api'), session('s_gone', 'Old', { archived: true })],
  workbenches: [bench('wb_1', 'Main', ['s_a']), bench('wb_2', 'Elsewhere')],
  activeWorkbenchId: 'wb_1',
})

test('workbench new takes a name and any number of sessions, as words or after --name', () => {
  assert.deepEqual(parseCliArgs(['workbench', 'new', '--name', 'Release', '--session', 'Docs', '--session=s_c']), { kind: 'workbench-write', action: 'new', name: 'Release', sessions: ['Docs', 's_c'] })
  assert.deepEqual(parseCliArgs(['workbench', 'new', 'Release', 'week']), { kind: 'workbench-write', action: 'new', name: 'Release week', sessions: [] })
  for (const args of [['workbench', 'new'], ['workbench', 'new', '--name', 'A', '--name', 'B'], ['workbench', 'new', '--name', 'A', 'B'], ['workbench', 'new', '--name', 'A', '--session'], ['workbench', 'new', '--name', 'A', '--all']]) {
    const answer = parseCliArgs(args) as { ok?: boolean; message?: string }
    assert.equal(answer.ok, false, args.join(' '))
    assert.match(answer.message!, /^oyakata: /)
  }
})

test('workbench add takes the workbench as words and at least one session', () => {
  assert.deepEqual(parseCliArgs(['workbench', 'add', 'Elsewhere', '--session', 'Docs']), { kind: 'workbench-write', action: 'add', to: 'Elsewhere', sessions: ['Docs'] })
  for (const args of [['workbench', 'add', 'Elsewhere'], ['workbench', 'add', '--session', 'Docs'], ['workbench', 'add', '--name', 'X', '--session', 'Docs']]) {
    assert.equal((parseCliArgs(args) as { ok?: boolean }).ok, false, args.join(' '))
  }
  const many = Array.from({ length: 13 }, (_, i) => ['--session', `s${i}`]).flat()
  assert.equal((parseCliArgs(['workbench', 'add', 'Main', ...many]) as { ok?: boolean }).ok, false)
})

test('a workbench is found by ID or by name in any case; two of one name ask for the ID', () => {
  const s = state()
  assert.equal((findWorkbench(s, 'wb_2') as { workbench: Workbench }).workbench.name, 'Elsewhere')
  assert.equal((findWorkbench(s, 'main') as { workbench: Workbench }).workbench.id, 'wb_1')
  assert.match((findWorkbench(s, 'nope') as { error: string }).error, /no workbench is named/)
  const twins = { ...s, workbenches: [...s.workbenches, bench('wb_3', 'Main')] }
  assert.match((findWorkbench(twins, 'Main') as { error: string }).error, /2 workbenches are named "Main"/)
})

test('a new workbench holds the sessions and the screen stays on the workbench that was shown', () => {
  const s = state()
  const { state: next, reply } = applyCliRequest(s, 's_a', { kind: 'workbench-place', workbench: 'wb_new', name: 'Release', sessions: ['s_a', 's_b', 's_c'] }, 5)
  assert.equal(reply.ok, true)
  assert.match(reply.message, /^Made the workbench "Release" \(wb_new\) with 3 sessions$/)
  const made = next.workbenches.find((w) => w.id === 'wb_new')!
  assert.deepEqual(sessionsInLayout(made.layout).sort(), ['s_a', 's_b', 's_c'])
  assert.equal(next.activeWorkbenchId, 'wb_1')
  assert.deepEqual(next.workbenches.find((w) => w.id === 'wb_1'), s.workbenches[0])
  assert.equal(next.workbenches.length, 3)
})

test('workbench add shows the session once, leaves one already there, and changes nothing else', () => {
  const s = state()
  const first = applyCliRequest(s, 's_a', { kind: 'workbench-place', workbench: 'wb_2', sessions: ['s_b', 's_b'] }, 5)
  assert.equal(first.reply.message, 'Added "Docs" to the workbench "Elsewhere"; already there: "Docs"')
  assert.deepEqual(sessionsInLayout(first.state.workbenches[1]!.layout), ['s_b'])
  const again = applyCliRequest(first.state, 's_a', { kind: 'workbench-place', workbench: 'wb_2', sessions: ['s_b'] }, 5)
  assert.equal(again.reply.message, 'Added nothing to the workbench "Elsewhere"; already there: "Docs"')
  assert.deepEqual(again.state.workbenches, first.state.workbenches)
  assert.equal(again.state.activeWorkbenchId, 'wb_1')
  // The session stays on the workbench that showed it too.
  assert.deepEqual(sessionsInLayout(again.state.workbenches[0]!.layout), ['s_a'])
})

test('a workbench or session that has gone is not made up', () => {
  const s = state()
  assert.equal(applyCliRequest(s, 's_a', { kind: 'workbench-place', workbench: 'wb_x', sessions: ['s_b'] }, 5).reply.ok, false)
  const gone = applyCliRequest(s, 's_a', { kind: 'workbench-place', workbench: 'wb_2', sessions: ['s_gone'] }, 5)
  assert.equal(gone.reply.ok, false)
  assert.equal(gone.state, s)
})

test('a session that runs commands unasked may not move one that may do more onto a workbench', () => {
  const as = (id: string, permission: string): Session => session(id, id, { launch: { permission }, chosenPermission: permission })
  const refusal = sessionSendPermission(as('s_d', 'auto'), as('s_c', 'bypassPermissions'), false, {}, 'move')
  assert.match(refusal ?? '', /so it cannot move it$/)
})
