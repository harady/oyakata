import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addFileTab, fileTabId, gridLayout, parseCliArgs, sessionsInLayout, type AppState, type Session } from './index.ts'

const session = (id: string, title: string): Session => ({ id, vendor: 'claude', cwd: `/work/${id}`, title, createdAt: 1 })
const state = (): AppState => ({
  version: 2,
  sessions: [session('s_a', 'A'), session('s_b', 'B')],
  workbenches: [{ id: 'w1', name: 'Main', layout: gridLayout(1, 2, ['s_a', 's_b']) }],
  activeWorkbenchId: 'w1',
})

test('open takes one file, and no option', () => {
  assert.deepEqual(parseCliArgs(['open', 'src/index.ts']), { kind: 'open', file: 'src/index.ts' })
  assert.deepEqual(parseCliArgs(['open', '--', '--odd name']), { kind: 'open', file: '--odd name' })
  // After --, a name that looks like a request for help is still a file.
  assert.deepEqual(parseCliArgs(['open', '--', '--help']), { kind: 'open', file: '--help' })
  assert.deepEqual(parseCliArgs(['open', '--', '-h']), { kind: 'open', file: '-h' })
  assert.match((parseCliArgs(['open', '--help']) as { message: string }).message, /^Usage: oyakata/)
  for (const args of [['open'], ['open', 'a', 'b'], ['open', '--new', 'a'], ['open', '']]) {
    const answer = parseCliArgs(args) as { ok?: boolean; message?: string }
    assert.equal(answer.ok, false, args.join(' '))
    assert.match(answer.message!, /^oyakata: /)
  }
})

test('open puts the file beside the session that asked, and what is shown stays', () => {
  const { state: next, reply } = addFileTab(state(), 's_a', '/work/s_a/notes.md')
  assert.equal(reply.ok, true)
  const layout = next.workbenches[0]!.layout
  assert.ok(sessionsInLayout(layout).includes(fileTabId('/work/s_a/notes.md')) || JSON.stringify(layout).includes(fileTabId('/work/s_a/notes.md')))
  const pane = JSON.stringify(layout)
  // The session of the pane is still the one shown, with the file as a tab after it.
  assert.match(pane, /"sessionId":"s_a"/)
  assert.ok(pane.indexOf('s_a') < pane.indexOf('notes.md'))
  assert.ok(!JSON.stringify(layout).includes('"sessionId":"file:'))
})

test('open leaves a file that is a tab already, and says so', () => {
  const once = addFileTab(state(), 's_a', '/work/s_a/notes.md').state
  const again = addFileTab(once, 's_a', '/work/s_a/notes.md')
  assert.equal(again.reply.ok, true)
  assert.match(again.reply.message, /^Already open/)
  assert.equal(again.state, once)
})

test('open refuses when no workbench shows the session', () => {
  const s = { ...state(), workbenches: [{ id: 'w1', name: 'Main', layout: gridLayout(1, 1, ['s_a']) }] }
  const answer = addFileTab(s, 's_b', '/work/x.md')
  assert.equal(answer.reply.ok, false)
  assert.equal(answer.state, s)
})
