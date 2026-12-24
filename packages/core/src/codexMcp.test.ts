import { test } from 'node:test'
import assert from 'node:assert/strict'
import { codexMcpAddEdit, codexMcpPlaces, codexMcpRemoveEdit, codexMcpSwitchEdit, parseCodexMcpList } from './codexMcp.ts'

const READ = {
  layers: [
    { name: { type: 'project', dotCodexFolder: 'C:\\shop\\.codex' }, version: 'p1', config: { mcp_servers: { staging: { command: 'node' } } } },
    { name: { type: 'user', file: 'config.toml', profile: null }, version: 'u1', config: { mcp_servers: { docs: {}, tickets: {}, staging: {} } } },
    { name: { type: 'system', file: 'config.toml' }, version: 's1', config: {} },
  ],
}
const LIST = JSON.stringify([
  { name: 'docs', enabled: false, transport: { type: 'stdio', command: 'npx', args: ['-y', 'docs'], env: { TOKEN: 'made-up-secret' } }, auth_status: 'unsupported' },
  { name: 'tickets', enabled: true, transport: { type: 'streamable_http', url: 'https://example.com/mcp', http_headers: { 'X-Key': 'made-up-secret' } }, auth_status: 'not_logged_in' },
  { name: 'staging', enabled: true, transport: { type: 'stdio', command: 'node', args: [], env: null }, auth_status: 'unsupported' },
  { name: 'bridge', enabled: true, transport: { type: 'stdio', command: 'npx', args: ['bridge', 'https://example.com/p?key=made-up-secret', '--db=postgres://me:made-up-secret@db.example.com/shop', 'https://example.com/plain'] } },
  { name: 'unreadable', enabled: true, transport: { type: 'streamable_http', url: 'https://me:made-up-secret@example.com:port/p?key=made-up-secret' } },
  { name: 'from-plugin', enabled: true, transport: { type: 'streamable_http', url: 'https://me:made-up-secret@example.com/p?key=made-up-secret' }, auth_status: 'o_auth' },
])

test('Codex servers are read with where each is set up, and without the values of their variables', () => {
  const rows = parseCodexMcpList(LIST, READ)
  assert.deepEqual(rows, [
    { name: 'docs', target: 'npx -y docs', on: false, from: 'user' },
    { name: 'tickets', target: 'https://example.com/mcp', on: true, signedIn: false, from: 'user' },
    { name: 'staging', target: 'node', on: true, from: 'project', file: 'C:\\shop\\.codex\\config.toml' },
    { name: 'bridge', target: 'npx bridge https://example.com/p?… --db=postgres://db.example.com/shop https://example.com/plain', on: true, from: 'other' },
    { name: 'unreadable', target: 'https://example.com:port/p?…', on: true, from: 'other' },
    { name: 'from-plugin', target: 'https://example.com/p?…', on: true, signedIn: true, from: 'other' },
  ])
  assert.ok(!JSON.stringify(rows).includes('made-up-secret'))
  assert.equal(parseCodexMcpList('error: no such command', READ), null)
  assert.equal(parseCodexMcpList('{}', READ), null)
})

test('a command is shown without the values of what is named as a secret', () => {
  const shown = (...args: string[]) => parseCodexMcpList(JSON.stringify([{ name: 'a', enabled: true, transport: { type: 'stdio', command: 'npx', args } }]), READ)?.[0]?.target
  assert.equal(shown('tool', '--api-key', 'made-up', '--port', '80'), 'npx tool --api-key … --port 80')
  assert.equal(shown('tool', '--access-token=made-up', '--port=80'), 'npx tool --access-token=… --port=80')
  assert.equal(shown('tool', '-e', 'GITHUB_TOKEN=made-up'), 'npx tool -e GITHUB_TOKEN=…')
  assert.equal(shown('tool', '--header', 'Authorization: Bearer made-up'), 'npx tool --header Authorization: …')
  assert.equal(shown('tool', '--header=X-Api-Key: made-up'), 'npx tool --header=X-Api-Key: …')
  assert.equal(shown('-c', 'API_KEY="made up" tool'), 'npx -c API_KEY=…')
  assert.equal(shown('tool', 'ghp_' + 'a1B2c3D4e5F6'.repeat(3)), 'npx tool …')
  assert.equal(shown('-c', 'tool --token made-up --port 80'), 'npx -c tool --token … --port 80')
  assert.equal(shown('/c', 'tool --api-key "made up" --db-pass \'made up\''), 'npx /c tool --api-key … --db-pass …')
  assert.equal(shown('-c', '"tool" --token "made-up"'), 'npx -c "tool" --token …')
  assert.equal(shown('tool', '--pass', 'made-up'), 'npx tool --pass …')
  // Nothing secret in these.
  assert.equal(shown('-c', 'tool --no-auth 80 --bypass on'), 'npx -c tool --no-auth 80 --bypass on')
  assert.equal(shown('-y', '@scope/keyboard', '--no-auth', '80', 'C:\\tools\\monkey'), 'npx -y @scope/keyboard --no-auth 80 C:\\tools\\monkey')
  assert.equal(shown('tool', '--token-limit', '500', 'https://example.com/key'), 'npx tool --token-limit 500 https://example.com/key')
})

test("the person's own servers and the version of their file are told apart from a project's", () => {
  const { own, version } = codexMcpPlaces(READ)
  assert.deepEqual([...own], ['docs', 'tickets', 'staging'])
  assert.equal(version, 'u1')
  assert.deepEqual([...codexMcpPlaces(undefined).own], [])
})

test('a new server is written with the names of its variables', () => {
  assert.deepEqual(codexMcpAddEdit({ transport: 'stdio', name: 'docs', command: 'npx', args: ['-y', 'docs'], variables: ['DOCS_KEY'] }),
    { keyPath: 'mcp_servers."docs"', value: { command: 'npx', args: ['-y', 'docs'], env_vars: ['DOCS_KEY'] }, mergeStrategy: 'replace' })
  assert.deepEqual(codexMcpAddEdit({ transport: 'http', name: 'a.b', url: 'https://example.com/mcp', tokenVariable: 'T' }),
    { keyPath: 'mcp_servers."a.b"', value: { url: 'https://example.com/mcp', bearer_token_env_var: 'T' }, mergeStrategy: 'replace' })
})

test('what is not fit to be a server is not written', () => {
  const stdio = { transport: 'stdio' as const, name: 'docs', command: 'npx', args: [], variables: [] }
  assert.ok(codexMcpAddEdit(stdio))
  assert.equal(codexMcpAddEdit({ ...stdio, name: 'a"b' }), null)
  assert.equal(codexMcpAddEdit({ ...stdio, command: ' ' }), null)
  assert.equal(codexMcpAddEdit({ ...stdio, variables: ['KEY=value'] }), null)
  assert.equal(codexMcpAddEdit({ ...stdio, args: ['a\nb'] }), null)
  assert.equal(codexMcpAddEdit({ transport: 'http', name: 'x', url: 'ftp://x' }), null)
  assert.equal(codexMcpAddEdit({ transport: 'http', name: 'x', url: 'https://x', tokenVariable: 'a b' }), null)
  assert.equal(codexMcpAddEdit(undefined as never), null)
})

test('one is turned off or taken away by its own key alone', () => {
  assert.deepEqual(codexMcpSwitchEdit('a.b', false), { keyPath: 'mcp_servers."a.b".enabled', value: false, mergeStrategy: 'upsert' })
  assert.deepEqual(codexMcpRemoveEdit('docs'), { keyPath: 'mcp_servers."docs"', value: null, mergeStrategy: 'replace' })
  assert.equal(codexMcpSwitchEdit('a"].x', true), null)
  assert.equal(codexMcpRemoveEdit(''), null)
})
