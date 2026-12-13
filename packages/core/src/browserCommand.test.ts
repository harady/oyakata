import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseBrowserCommand } from './browserCommand.ts'

const bad = (v: unknown) => (v as { ok?: boolean }).ok === false

test('open takes one http or https address and nothing else', () => {
  assert.deepEqual(parseBrowserCommand('open', ['https://example.com/a']), { kind: 'browser', verb: 'open', url: 'https://example.com/a' })
  assert.ok(bad(parseBrowserCommand('open', [])))
  assert.ok(bad(parseBrowserCommand('open', ['javascript:alert(1)'])))
  assert.ok(bad(parseBrowserCommand('open', ['file:///etc/passwd'])))
  assert.ok(bad(parseBrowserCommand('open', ['https://u:p@example.com/'])))
  assert.ok(bad(parseBrowserCommand('open', ['https://a.example', 'https://b.example'])))
})

test('click and type name a thing by its number', () => {
  assert.deepEqual(parseBrowserCommand('click', ['e12']), { kind: 'browser', verb: 'click', ref: 12 })
  assert.deepEqual(parseBrowserCommand('click', ['3']), { kind: 'browser', verb: 'click', ref: 3 })
  assert.ok(bad(parseBrowserCommand('click', ['#submit'])))
  assert.ok(bad(parseBrowserCommand('click', [])))
  assert.deepEqual(parseBrowserCommand('type', ['4', 'hello', 'world']), { kind: 'browser', verb: 'type', ref: 4, text: 'hello world' })
  assert.ok(bad(parseBrowserCommand('type', ['4'])))
  assert.ok(bad(parseBrowserCommand('type', ['4', 'x'.repeat(5001)])))
})

test('snapshot and screenshot take no words; anything else is unknown', () => {
  assert.deepEqual(parseBrowserCommand('snapshot', []), { kind: 'browser', verb: 'snapshot' })
  assert.ok(bad(parseBrowserCommand('snapshot', ['--tab', '2'])))
  assert.deepEqual(parseBrowserCommand('screenshot', []), { kind: 'browser', verb: 'screenshot' })
  assert.ok(bad(parseBrowserCommand('eval', ['1'])))
  assert.ok(bad(parseBrowserCommand(undefined, [])))
})
