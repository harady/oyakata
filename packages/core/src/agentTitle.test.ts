import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyAgentTitle, defaultTitle, parseState, renameSession, startDraft, type AppState } from './index.ts'

const cwd = '/work/app'
const stateWith = (title: string): AppState =>
  parseState({
    version: 2,
    sessions: [{ id: 's', vendor: 'grok', cwd, title, createdAt: 1, chatOnly: true }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's' } }],
    activeWorkbenchId: 'wb',
  })!
const titleOf = (s: AppState) => s.sessions[0]!.title

test('the tab follows the agent’s title, also the next one and after a restart', () => {
  const named = applyAgentTitle(stateWith(defaultTitle('grok', cwd)), 's', 'Login form tests')
  assert.equal(titleOf(named), 'Login form tests')
  const kept = parseState(JSON.parse(JSON.stringify(named)))!
  assert.equal(titleOf(applyAgentTitle(kept, 's', 'Login form, fixed')), 'Login form, fixed')
})

test('a name given to the tab is kept', () => {
  assert.equal(titleOf(applyAgentTitle(stateWith('Reviewer'), 's', 'Login form tests')), 'Reviewer')
  const renamed = renameSession(applyAgentTitle(stateWith(defaultTitle('grok', cwd)), 's', 'First'), 's', 'Mine', 5)
  assert.equal(titleOf(applyAgentTitle(renamed, 's', 'Second')), 'Mine')
})

test('a chat started with a first message takes the agent’s title in place of it', () => {
  const draft = parseState(
    { version: 2, sessions: [{ id: 's', vendor: 'grok', cwd, title: 'New session', createdAt: 1, draft: true }], workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's' } }], activeWorkbenchId: 'wb' },
    { drafts: true },
  )!
  const started = startDraft(draft, 's', { message: 'Why do unit tests help a login form?', view: 'chat' })
  assert.equal(titleOf(applyAgentTitle(started, 's', 'Login form tests')), 'Login form tests')
})

test('an empty title changes nothing', () => {
  const state = stateWith(defaultTitle('grok', cwd))
  assert.equal(applyAgentTitle(state, 's', '  '), state)
})
