import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addFileTab, addFolderPage, fileTabId, gridLayout, parseCliArgs, sessionsInLayout, type AppState, type Session } from './index.ts'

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

const page = { vendor: 'claude' as const }
const tabs = (s: AppState) => s.workbenches.map((w) => sessionsInLayout(w.layout))

test('open on a folder adds its New session page as a tab, starting nothing, and what is shown stays', () => {
  const { state: next, reply } = addFolderPage(state(), 's_a', '/work/my web', page, 's_new')
  assert.deepEqual([reply.ok, /^Opened a New session page for \/work\/my web beside "A"/.test(reply.message)], [true, true])
  const made = next.sessions.find((s) => s.id === 's_new')
  assert.deepEqual([made?.draft, made?.cwd], [true, '/work/my web'])
  assert.deepEqual(tabs(next), [['s_a', 's_new', 's_b']])
  assert.match(JSON.stringify(next.workbenches[0]!.layout), /"sessionId":"s_a"/)
  assert.ok(!JSON.stringify(next.workbenches[0]!.layout).includes('"sessionId":"s_new"'))
})

test('a page open for that folder is left where it is, and one for another folder is not moved to it', () => {
  const once = addFolderPage(state(), 's_a', '/work/web', page, 's_web').state
  const again = addFolderPage(once, 's_a', '/work/web/', page, 's_again')
  assert.match(again.reply.message, /^Already open/)
  assert.equal(again.state, once)
  const other = addFolderPage(once, 's_a', '/work/api', page, 's_api').state
  assert.deepEqual(other.sessions.filter((s) => s.draft).map((s) => [s.id, s.cwd]), [['s_web', '/work/web'], ['s_api', '/work/api']])
})

test('the page goes on the workbench of the session that asked, and the one on screen stays', () => {
  const two: AppState = { ...state(), workbenches: [{ id: 'w1', name: 'Main', layout: gridLayout(1, 1, ['s_a']) }, { id: 'w2', name: 'Other', layout: gridLayout(1, 1, ['s_b']) }] }
  const { state: next } = addFolderPage(two, 's_b', '/work/web', page, 's_new')
  assert.equal(next.activeWorkbenchId, 'w1')
  assert.deepEqual(tabs(next), [['s_a'], ['s_b', 's_new']])
})
