import { test } from 'node:test'
import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseCodexServerLine, type ClaudeStreamEvent } from '@oyakata/core'
import { codexChatWarnings } from './main/codexChatWarnings.ts'

function chat(cwd?: string) {
  const sent: ClaudeStreamEvent[] = []
  const updates = codexChatWarnings(cwd, (event) => sent.push(event))
  const say = (method: string, params: object) => {
    for (const event of parseCodexServerLine(JSON.stringify({ method, params }))) if (event.kind === 'warning') updates.accept(event)
  }
  return { sent, say, open: updates.open }
}

test('only this project or this thread can supply a warning, even while the thread opens', () => {
  const cwd = join(homedir(), 'example-project')
  const { sent, say, open } = chat(cwd)
  const path = join(cwd, '.codex', 'config.toml')
  say('configWarning', { path, summary: 'Check  this' })
  say('configWarning', { path, summary: 'Check this' })
  say('configWarning', { path: join(homedir(), '.codex', 'config.toml'), summary: 'Global' })
  say('warning', { threadId: 'other', message: 'Other' })
  assert.equal(sent.length, 0)
  open('here')
  say('configWarning', { threadId: 'other', path, summary: 'Not here' })
  say('warning', { message: 'No thread' })
  say('warning', { threadId: 'here', message: 'One\nline' })
  say('warning', { threadId: 'here', message: 'One line' })
  assert.deepEqual(sent, [
    { kind: 'codex-warning', threadId: 'here', message: 'Check this' },
    { kind: 'codex-warning', threadId: 'here', message: 'One line' },
  ])
  for (let i = 0; i < 30; i++) say('warning', { threadId: 'here', message: 'Warning ' + i })
  assert.equal(sent.length, 10)
})

test('opening the home folder does not make global settings local', () => {
  const { sent, say, open } = chat(homedir())
  open('here')
  say('configWarning', { path: join(homedir(), '.codex', 'config.toml'), summary: 'Global' })
  assert.deepEqual(sent, [])
})

test('a global setting repeated as a thread warning stays out of the chat in either order', () => {
  const { sent, say, open } = chat()
  const message = 'Unrecognized setting'
  say('configWarning', { summary: message })
  open('here')
  say('warning', { threadId: 'here', message })
  assert.equal(sent.length, 0)
  say('warning', { threadId: 'here', message: 'Repeated' })
  say('configWarning', { path: '/other/config.toml', summary: 'Repeated' })
  const line = { kind: 'codex-warning', threadId: 'here', message: 'Repeated' }
  assert.deepEqual(sent, [line, { ...line, withdrawn: true }])
})
