import assert from 'node:assert/strict'
import { test } from 'node:test'
import { claudeMcpAnswerLine, parseClaudeStreamLine } from './claudeStream.ts'
import { mcpAnswerResult, mcpAsk, mcpFieldProblem, parseMcpAnswer, type McpAsk, type McpValues } from './mcpAsk.ts'
import { parseMobileAnswer } from './mobile.ts'

const line = (request: object) => JSON.stringify({ type: 'control_request', request_id: 'r1', request: { subtype: 'elicitation', mcp_server_name: 'deploy', message: 'Go on?', ...request } })
const form = (properties: object, required: string[] = []) => mcpAsk({ server: 'deploy', message: 'Go on?', mode: 'form', requestedSchema: { type: 'object', properties, required } })!

test('what an MCP server asks is read from the stream, also from the hello’s answer', () => {
  const ask = { server: 'deploy', message: 'Go on?', fields: [] }
  assert.deepEqual(parseClaudeStreamLine(line({ mode: 'form', requested_schema: { type: 'object', properties: {} } })), [{ kind: 'mcp-ask', requestId: 'r1', server: 'deploy', ask }])
  assert.deepEqual(parseClaudeStreamLine(line({})), [{ kind: 'mcp-ask', requestId: 'r1', server: 'deploy', ask }])
  const hello = JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'h', response: {}, pending_elicitation_requests: [JSON.parse(line({}))] } })
  assert.deepEqual(parseClaudeStreamLine(hello).at(-1), { kind: 'mcp-ask', requestId: 'r1', server: 'deploy', ask })
})

test('the server is named as the person set it up, and all it says the question is about is shown', () => {
  const [event] = parseClaudeStreamLine(line({ display_name: 'Payments', title: 'Allow a transfer', description: 'To the shop', message: 'Go on?' }))
  assert.deepEqual(event, { kind: 'mcp-ask', requestId: 'r1', server: 'deploy', ask: { server: 'deploy', message: 'Payments\nAllow a transfer\nTo the shop\nGo on?', fields: [] } })
  const [again] = parseClaudeStreamLine(line({ title: 'Go on?', message: 'Go on?' }))
  assert.equal(again?.kind === 'mcp-ask' && again.ask?.message, 'Go on?')
})

test('each kind of value is read, with what it starts as', () => {
  const { fields } = form({
    name: { type: 'string', title: 'Name', description: 'Of the site', minLength: 2, maxLength: 5, default: 'web' },
    mail: { type: 'string', format: 'email' },
    copies: { type: 'integer', minimum: 1, maximum: 3, default: 2 },
    sure: { type: 'boolean', default: false },
    place: { type: 'string', enum: ['eu', 'us'], enumNames: ['Europe', 'America'], default: 'us' },
    color: { type: 'string', oneOf: [{ const: '#f00', title: 'Red' }] },
    tags: { type: 'array', minItems: 1, items: { anyOf: [{ const: 'a', title: 'A' }, { const: 'b', title: 'B' }] }, default: ['b', 'x'] },
  }, ['name'])
  assert.deepEqual(fields, [
    { key: 'name', label: 'Name', description: 'Of the site', required: true, kind: 'text', min: 2, max: 5, initial: 'web' },
    { key: 'mail', label: 'mail', required: false, kind: 'text', format: 'email' },
    { key: 'copies', label: 'copies', required: false, kind: 'number', integer: true, min: 1, max: 3, initial: '2' },
    { key: 'sure', label: 'sure', required: false, kind: 'boolean', initial: false },
    { key: 'place', label: 'place', required: false, kind: 'one', choices: [{ value: 'eu', label: 'Europe' }, { value: 'us', label: 'America' }], initial: 'us' },
    { key: 'color', label: 'color', required: false, kind: 'one', choices: [{ value: '#f00', label: 'Red' }] },
    { key: 'tags', label: 'tags', required: false, kind: 'many', choices: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], min: 1, initial: ['b'] },
  ])
})

test('what the card cannot show is set aside, so that its tool ends', () => {
  for (const request of [
    { mode: 'form', requested_schema: { type: 'object', properties: { deep: { type: 'object', properties: {} } } } },
    { mode: 'form', requested_schema: { type: 'object', properties: { n: { type: 'string', enum: [1, 2] } } } },
    { mode: 'voice' },
    { mode: 'url' },
    { mode: 'url', url: 'file:///etc/passwd' },
    { mode: 'url', url: 'javascript:alert(1)' },
    { mode: 'url', url: 'https://bank.example@evil.example/' },
  ]) {
    assert.deepEqual(parseClaudeStreamLine(line(request)), [{ kind: 'mcp-ask', requestId: 'r1', server: 'deploy', ask: null }], JSON.stringify(request))
  }
  assert.deepEqual(JSON.parse(claudeMcpAnswerLine('r1', null, null)).response, { subtype: 'success', request_id: 'r1', response: { action: 'cancel' } })
})

test('a page’s address hides nothing', () => {
  assert.equal(mcpAsk({ server: 'deploy', message: '', mode: 'url', url: 'https://аpple.example/\u202Emoc' })!.url, 'https://xn--pple-43d.example/%E2%80%AEmoc')
})

test('an answer is given on as MCP takes it, or set aside when it does not fit', () => {
  const ask = form({ name: { type: 'string' }, copies: { type: 'integer', maximum: 3 }, sure: { type: 'boolean' }, note: { type: 'string' } }, ['name'])
  const accept = (values: McpValues) => mcpAnswerResult(ask, { action: 'accept', values })
  assert.deepEqual(accept({ name: 'web', copies: '2', sure: false, note: '', other: 'x' }), { action: 'accept', content: { name: 'web', copies: 2, sure: false } })
  for (const wrong of [{}, { name: '' }, { name: 'web', copies: '4' }, { name: 'web', copies: '1.5' }, { name: 'web', sure: 'yes' }] as McpValues[]) assert.deepEqual(accept(wrong), { action: 'cancel' })
  assert.deepEqual(mcpAnswerResult(ask, { action: 'decline' }), { action: 'decline' })
  assert.deepEqual(mcpAnswerResult(ask, null), { action: 'cancel' })
  const page: McpAsk = { server: 's', message: '', fields: [], url: 'https://example.com/' }
  assert.deepEqual(mcpAnswerResult(page, { action: 'accept', values: { a: 'b' } }), { action: 'accept' })
  assert.deepEqual(mcpAnswerResult(form({}), { action: 'accept' }), { action: 'accept', content: {} })
})

test('a value is checked for what was asked', () => {
  const problem = (o: object, value: string | boolean | string[]) => mcpFieldProblem(form({ v: o }, ['v']).fields[0]!, value)
  assert.equal(problem({ type: 'string', format: 'email' }, 'a@b.example'), undefined)
  assert.equal(problem({ type: 'string', format: 'email' }, 'a b'), 'invalid')
  assert.equal(problem({ type: 'string', format: 'uri' }, 'example'), 'invalid')
  assert.equal(problem({ type: 'string', format: 'date' }, '2026-12-26'), undefined)
  assert.equal(problem({ type: 'string', format: 'date-time' }, '2026-12-26T01:02:03.000Z'), undefined)
  assert.equal(problem({ type: 'string', maxLength: 1 }, '👍'), undefined)
  assert.equal(problem({ type: 'number' }, ' '), 'invalid')
  assert.equal(problem({ type: 'array', items: { enum: ['a', 'b'] }, maxItems: 1 }, ['a', 'b']), 'invalid')
  assert.equal(problem({ type: 'boolean' }, false), undefined)
  assert.equal(problem({ type: 'string' }, ''), 'missing')
})

test('an answer from a phone is checked', () => {
  assert.deepEqual(parseMobileAnswer({ behavior: 'mcp', answer: { action: 'accept', values: { a: 'b', c: true, d: ['e'] } } }), { behavior: 'mcp', answer: { action: 'accept', values: { a: 'b', c: true, d: ['e'] } } })
  assert.deepEqual(parseMobileAnswer({ behavior: 'mcp', answer: { action: 'cancel', more: 1 } }), { behavior: 'mcp', answer: { action: 'cancel' } })
  for (const wrong of [undefined, {}, { action: 'allow' }, { action: 'accept', values: { a: 1 } }, { action: 'accept', values: { a: 'x'.repeat(10_001) } }]) assert.equal(parseMcpAnswer(wrong), null)
})
