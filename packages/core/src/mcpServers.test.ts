import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isValidMcpName, mcpAddArgs, mcpjsonServerDisabled, mcpRemoveArgs, parseMcpList, withMcpjsonServerSwitch } from './mcpServers.ts'

const LIST = `Checking MCP server health…

claude.ai Claude Docs: https://api.anthropic.com/v1/pages/mcp - ✔ Connected
plugin:engineering:slack: https://mcp.slack.com/mcp (HTTP) - ! Needs authentication
plugin:engineering:gmail:  (HTTP) - - Not configured
local-db: node ./srv-a.js --flag - x - ✘ Failed to connect
google-sheets: uvx mcp-sheets@latest --creds-file-path C:/x/a.json - - Not checked (folder not trusted; run \`claude\` here)
proj: npx thing - ⏸ Pending approval
`

test('claude mcp list lines become rows', () => {
  const rows = parseMcpList(LIST)
  assert.deepEqual(rows.map((r) => [r.name, r.state]), [
    ['claude.ai Claude Docs', 'connected'],
    ['plugin:engineering:slack', 'needs-auth'],
    ['plugin:engineering:gmail', 'not-configured'],
    ['local-db', 'failed'],
    ['google-sheets', 'not-checked'],
    ['proj', 'pending'],
  ])
  assert.equal(rows[1]?.target, 'https://mcp.slack.com/mcp')
})

test('a server is listed without the values of what is named as a secret', () => {
  const shown = (target: string) => parseMcpList(`a: ${target} - ✔ Connected`)[0]?.target
  assert.equal(shown('npx tool --api-key made-up --port 80'), 'npx tool --api-key … --port 80')
  assert.equal(shown('npx tool --access-token=made-up --port=80'), 'npx tool --access-token=… --port=80')
  assert.equal(shown('npx tool --header Authorization: Bearer made-up --port 80'), 'npx tool --header Authorization: … --port 80')
  assert.equal(shown('npx tool --header Authorization: ApiKey made-up --port 80'), 'npx tool --header Authorization: … --port 80')
  assert.equal(shown('npx tool --header Cookie: a=made-up; b=made-up'), 'npx tool --header Cookie: …')
  assert.equal(shown('docker run -e GITHUB_TOKEN=made-up image'), 'docker run -e GITHUB_TOKEN=… image')
  assert.equal(shown('npx tool ghp_' + 'a1B2c3D4e5F6'.repeat(3) + ' on'), 'npx tool … on')
  assert.equal(shown('https://me:made-up@example.com/mcp?key=made-up (HTTP)'), 'https://example.com/mcp?…')
  assert.equal(shown('uvx sheets@latest --creds-file-path C:/x/a.json --no-auth 80'), 'uvx sheets@latest --creds-file-path C:/x/a.json --no-auth 80')
})

test('names are checked before they reach the CLI', () => {
  assert.equal(isValidMcpName('my-server'), true)
  assert.equal(isValidMcpName('--scope'), false)
  assert.equal(isValidMcpName('a b'), false)
  assert.equal(isValidMcpName(''), false)
})

test('add arguments keep the server command out of the options', () => {
  assert.deepEqual(mcpAddArgs({ name: 's', scope: 'project', transport: 'stdio', target: 'node', args: ['a.js', '--x'], env: { K: 'v' } }),
    ['mcp', 'add', '--scope', 'project', '--transport', 'stdio', 's', '--env', 'K=v', '--', 'node', 'a.js', '--x'])
  assert.deepEqual(mcpAddArgs({ name: 's', scope: 'user', transport: 'http', target: 'https://x.test/mcp' }),
    ['mcp', 'add', '--scope', 'user', '--transport', 'http', 's', 'https://x.test/mcp'])
  assert.equal(mcpAddArgs({ name: 's', scope: 'user', transport: 'http', target: 'ftp://x' }), null)
  assert.equal(mcpAddArgs({ name: 's', scope: 'user', transport: 'http', target: 'https://x.test/mcp', env: { K: 'v' } }), null)
  assert.equal(mcpAddArgs({ name: '-x', scope: 'user', transport: 'stdio', target: 'node' }), null)
  assert.equal(mcpAddArgs({ name: 's', scope: 'user', transport: 'stdio', target: 'node', env: { 'a b': '1' } }), null)
})

test('remove names a scope only when asked', () => {
  assert.deepEqual(mcpRemoveArgs('s'), ['mcp', 'remove', 's'])
  assert.deepEqual(mcpRemoveArgs('s', 'local'), ['mcp', 'remove', '--scope', 'local', 's'])
  assert.equal(mcpRemoveArgs('s', 'x' as never), null)
})

test('the project switch keeps other settings and empties itself', () => {
  const off = withMcpjsonServerSwitch({ a: 1 }, 'srv', false)
  assert.deepEqual(off, { a: 1, disabledMcpjsonServers: ['srv'] })
  assert.equal(mcpjsonServerDisabled(off!, 'srv'), true)
  assert.deepEqual(withMcpjsonServerSwitch(off!, 'srv', true), { a: 1 })
})
