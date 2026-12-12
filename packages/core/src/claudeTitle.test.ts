import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyClaudeTitle, defaultTitle, parseState, renameSession, startDraft, type AppState } from './index.ts'

const cwd = '/work/app'
const wb = [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's' } }]
const stateWith = (title: string, extra: object = {}): AppState =>
  parseState({ version: 2, sessions: [{ id: 's', vendor: 'claude', cwd, title, createdAt: 1, ...extra }], workbenches: wb, activeWorkbenchId: 'wb' })!
const titleOf = (s: AppState) => s.sessions[0]!.title
const started = (message: string): AppState => {
  const draft = parseState({ version: 2, sessions: [{ id: 's', vendor: 'claude', cwd, title: 'New session', createdAt: 1, draft: true }], workbenches: wb, activeWorkbenchId: 'wb' }, { drafts: true })!
  return startDraft(draft, 's', { message })
}

test('a chat takes the first words of its first message, then the title Claude Code gives it', () => {
  const first = started('Why does the login form reject plus signs?\nMore detail')
  assert.equal(titleOf(first), 'Why does the login form reject plus signs?')
  const named = applyClaudeTitle(first, 's', 'Login form plus signs')
  assert.equal(titleOf(named), 'Login form plus signs')
  // It follows the next title too, also after the app was restarted.
  const again = parseState(JSON.parse(JSON.stringify(named)))!
  assert.equal(titleOf(applyClaudeTitle(again, 's', 'Login form: plus signs fixed')), 'Login form: plus signs fixed')
})

test('a tab with the default title takes the title too', () => {
  assert.equal(titleOf(applyClaudeTitle(stateWith(defaultTitle('claude', cwd)), 's', 'Fix flaky test')), 'Fix flaky test')
})

test('a name someone gave is never replaced', () => {
  assert.equal(titleOf(applyClaudeTitle(stateWith('Reviewer'), 's', 'Fix flaky test')), 'Reviewer')
  const renamed = renameSession(started('first words'), 's', 'Mine', 5)
  assert.equal(titleOf(applyClaudeTitle(renamed, 's', 'Fix flaky test')), 'Mine')
  assert.equal(titleOf(applyClaudeTitle(stateWith('Mine', { titleSince: 7, titleTracksClaude: true }), 's', 'Fix flaky test')), 'Mine')
})

test('only a Claude Code session follows it, and an empty or same title changes nothing', () => {
  const codex = parseState({ version: 2, sessions: [{ id: 's', vendor: 'codex', cwd, title: defaultTitle('codex', cwd), createdAt: 1 }], workbenches: wb, activeWorkbenchId: 'wb' })!
  assert.equal(applyClaudeTitle(codex, 's', 'Fix flaky test'), codex)
  const state = stateWith(defaultTitle('claude', cwd))
  assert.equal(applyClaudeTitle(state, 's', '   '), state)
  const same = started('Fix flaky test')
  assert.equal(applyClaudeTitle(same, 's', 'Fix flaky test'), same)
})
