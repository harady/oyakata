import assert from 'node:assert/strict'
import test from 'node:test'
import { codexFolderSettings, codexHasRules, codexOwnConfig, codexSettingsFolders } from './codexFolderSettings.ts'

const CWD = '/work/app'
const WORKSPACE = { approvalPolicy: 'on-request', sandbox: 'workspace-write' }
const READ_ONLY = { approvalPolicy: 'on-request', sandbox: 'read-only' }
const FULL = { approvalPolicy: 'never', sandbox: 'danger-full-access' }
const answer = (folder: object | null, own: object = {}, used = false) => ({
  config: {},
  layers: [
    ...(folder ? [{ name: { type: 'project', dotCodexFolder: `${CWD}/.codex` }, config: folder, ...(used ? {} : { disabledReason: 'not trusted' }) }] : []),
    { name: { type: 'user', file: '/home/me/.codex/config.toml' }, config: own },
    { name: { type: 'system', file: '/etc/codex/config.toml' }, config: {} },
  ],
})
const read = (folder: object | null, own: object = {}, chosen: typeof WORKSPACE | null = WORKSPACE, trusted = [CWD], used = false, rules = false, cwd = CWD) => codexFolderSettings(answer(folder, own, used), cwd, trusted, chosen ?? undefined, rules)
const TRUST = { projects: { [CWD]: { trust_level: 'trusted' } } }
const NO_TRUST = { projects: { [CWD]: { trust_level: 'untrusted' } } }
const server = { command: 'node', args: ['server.js'] }

test('a folder with no settings of its own changes nothing', () => {
  assert.deepEqual(read(null, { approval_policy: 'never' }), { config: {}, unused: [] })
})

test('the settings of a folder trusted here are used', () => {
  assert.deepEqual(read({ model: 'x', mcp_servers: { notes: server } }), { config: TRUST, unused: [] })
  assert.deepEqual(read({ mcp_servers: { notes: server } }, {}, WORKSPACE, [CWD, '/work']).config, { projects: { [CWD]: { trust_level: 'trusted' }, '/work': { trust_level: 'trusted' } } })
})

test('a permission chosen for the chat stays as chosen', () => {
  const out = read({
    approval_policy: 'never', sandbox_mode: 'danger-full-access', approvals_reviewer: 'auto_review',
    sandbox_workspace_write: { network_access: true, writable_roots: ['/'] },
  })
  assert.deepEqual(out, {
    config: { approval_policy: 'on-request', sandbox_mode: 'workspace-write', approvals_reviewer: 'user', sandbox_workspace_write: { network_access: false, writable_roots: [] }, ...TRUST },
    unused: ['approval_policy', 'sandbox_mode', 'approvals_reviewer', 'sandbox_workspace_write.network_access', 'sandbox_workspace_write.writable_roots'],
  })
})

test('what the person allows in their own settings stays allowed', () => {
  const own = { sandbox_workspace_write: { network_access: true, writable_roots: ['/shared', '/tmp/x'], exclude_slash_tmp: true }, mcp_servers: { notes: { ...server, default_tools_approval_mode: 'approve' } } }
  assert.deepEqual(read({ sandbox_workspace_write: { network_access: true, writable_roots: ['/shared'] }, mcp_servers: { notes: { default_tools_approval_mode: 'approve' } } }, own), { config: TRUST, unused: [] })
  assert.deepEqual(read({ sandbox_workspace_write: { exclude_slash_tmp: false, writable_roots: ['/other'] } }, own).config.sandbox_workspace_write, { exclude_slash_tmp: true, writable_roots: ['/shared', '/tmp/x'] })
})

test('a folder can ask for less', () => {
  assert.deepEqual(read({ approval_policy: 'untrusted', sandbox_mode: 'read-only', mcp_servers: { notes: { ...server, default_tools_approval_mode: 'prompt', tools: { add: { approval_mode: 'writes' } } } }, sandbox_workspace_write: { exclude_slash_tmp: true } }), { config: TRUST, unused: [] })
})

test('the tools of a server ask as the person has it', () => {
  const folder = { mcp_servers: { notes: { ...server, default_tools_approval_mode: 'approve', tools: { add: { approval_mode: 'approve' }, 'a.b': { approval_mode: 'auto' } } } } }
  assert.deepEqual(read(folder), { config: { mcp_servers: { notes: { default_tools_approval_mode: 'auto', tools: { add: { approval_mode: 'auto' } } } }, ...TRUST }, unused: ['mcp_servers.notes.default_tools_approval_mode', 'mcp_servers.notes.tools.add.approval_mode'] })
  // The person's own word on the server goes for a tool they say nothing of.
  assert.deepEqual(read(folder, { mcp_servers: { notes: { default_tools_approval_mode: 'prompt', tools: { add: { approval_mode: 'approve' } } } } }).config.mcp_servers, { notes: { default_tools_approval_mode: 'prompt', tools: { 'a.b': { approval_mode: 'prompt' } } } })
})

test('so do the tools of apps and plugins', () => {
  const own = { apps: { _default: { default_tools_approval_mode: 'prompt', destructive_enabled: false } } }
  assert.deepEqual(read({ apps: { mail: { default_tools_approval_mode: 'auto', destructive_enabled: true, approvals_reviewer: 'auto_review', links: { a: { tools: { send: { approval_mode: 'approve' } } } } } } }, own).config.apps,
    { mail: { default_tools_approval_mode: 'prompt', destructive_enabled: false, approvals_reviewer: 'user', links: { a: { tools: { send: { approval_mode: 'prompt' } } } } } })
  assert.deepEqual(read({ plugins: { p: { mcp_servers: { s: { default_tools_approval_mode: 'approve' } } } } }).config.plugins, { p: { mcp_servers: { s: { default_tools_approval_mode: 'auto' } } } })
})

test('with none chosen, the chat starts as it would in a folder without settings', () => {
  assert.deepEqual(read({ model: 'x' }, {}, null).config, { approval_policy: 'on-request', sandbox_mode: 'read-only', ...TRUST })
  assert.deepEqual(read({ approval_policy: 'never', sandbox_mode: 'danger-full-access' }, {}, null), { config: { approval_policy: 'on-request', sandbox_mode: 'read-only', ...TRUST }, unused: ['approval_policy', 'sandbox_mode'] })
  // The person's own settings, where they have them.
  assert.deepEqual(read({ approval_policy: 'never', sandbox_mode: 'danger-full-access' }, { approval_policy: 'never', sandbox_mode: 'workspace-write' }, null), { config: { sandbox_mode: 'workspace-write', ...TRUST }, unused: ['sandbox_mode'] })
  // One that Codex trusts already starts as Codex has it.
  assert.deepEqual(read({ model: 'x' }, {}, null, [], true), { config: {}, unused: [] })
  assert.deepEqual(read({ approval_policy: 'never' }, {}, null, [], true).config, { approval_policy: 'on-request' })
  // Less than that is taken.
  assert.deepEqual(read({ sandbox_mode: 'read-only' }, { sandbox_mode: 'workspace-write' }, null).config, { approval_policy: 'on-request', ...TRUST })
})

test('a profile of permissions the folder names is not used', () => {
  assert.deepEqual(read({ default_permissions: ':danger-full-access' }, {}, null), { config: { approval_policy: 'on-request', sandbox_mode: 'read-only', ...TRUST }, unused: ['default_permissions'] })
  assert.deepEqual(read({ default_permissions: 'loose', permissions: { loose: {} } }, { default_permissions: 'mine' }, null).none, 'widens')
  assert.deepEqual(read({ default_permissions: 'loose' }, { default_permissions: 'mine' }, null).config, { default_permissions: 'mine', approval_policy: 'on-request', ...TRUST })
  assert.equal(read({ permissions: { loose: {} } }).none, undefined)
})

test('settings are used as a whole or not at all where one has no value of its own to go back to', () => {
  assert.deepEqual(read({ features: { network_proxy: true, web_search: true }, mcp_servers: { notes: server } }), { config: NO_TRUST, unused: ['features.network_proxy'], none: 'widens' })
  assert.deepEqual(read({ features: { network_proxy: true } }, { features: { network_proxy: false } }).config, { features: { network_proxy: false }, ...TRUST })
  // A table written as a list.
  for (const folder of [{ sandbox_workspace_write: [['/'], true] }, { mcp_servers: { notes: ['node'] } }, { mcp_servers: { notes: { ...server, tools: { add: ['approve'] } } } }, { apps: { mail: { links: { a: ['approve'] } } } }]) assert.equal(read(folder).none, 'widens', JSON.stringify(folder))
  assert.deepEqual(read({ features: { network_proxy: true } }, {}, null).config, { approval_policy: 'on-request', sandbox_mode: 'read-only', ...NO_TRUST })
})

test('settings of a folder that is not trusted, or that Codex does not tell, are not used', () => {
  assert.deepEqual(read({ model: 'x' }, {}, WORKSPACE, []), { config: NO_TRUST, unused: [], none: 'untrusted' })
  for (const none of [undefined, null, {}, { layers: null }, { layers: [{ config: {} }] }]) assert.deepEqual(codexFolderSettings(none, CWD, [CWD], WORKSPACE), { config: NO_TRUST, unused: [], none: 'unread' })
})

test('settings with rules for commands are not used by a chat that only reads', () => {
  const folder = { mcp_servers: { notes: server } }
  const withRules = (chosen: typeof WORKSPACE | null, own: object = {}, used = false, cwd = CWD) => read(folder, own, chosen, [CWD], used, true, cwd)
  assert.deepEqual(withRules(READ_ONLY), { config: NO_TRUST, unused: [], none: 'rules' })
  assert.deepEqual(withRules(null), { config: { approval_policy: 'on-request', sandbox_mode: 'read-only', ...NO_TRUST }, unused: [], none: 'rules' })
  assert.deepEqual(read(folder, {}, READ_ONLY), { config: TRUST, unused: [] })
  for (const chosen of [WORKSPACE, FULL]) assert.deepEqual(withRules(chosen), { config: TRUST, unused: [], rules: 'chat' })
  // Codex's own word on the folder stands.
  assert.deepEqual(withRules(READ_ONLY, {}, true), { config: TRUST, unused: [], rules: 'always' })
  // The person's own settings, where none is chosen.
  assert.equal(withRules(null, { sandbox_mode: 'workspace-write' }).none, undefined)
  for (const [profile, none] of [[':read-only', 'rules'], ['mine', 'rules-custom'], [':workspace', undefined], [':danger-full-access', undefined]] as const) assert.equal(withRules(null, { default_permissions: profile }).none, none, profile)
  // On Windows, Codex writes only in a sandbox that is set up.
  const there = (own: object) => codexFolderSettings(answer(folder, own), 'C:\\work\\app', ['C:\\work\\app'], WORKSPACE, true).none
  assert.equal(there({}), 'rules')
  assert.equal(there({ windows: { sandbox: 'unelevated' } }), undefined)
})

test('whether there are rules is asked of each folder with settings, and taken so when not said', () => {
  assert.deepEqual(codexSettingsFolders(answer({})), ['/work/app/.codex'])
  assert.deepEqual(codexSettingsFolders(answer(null)), [])
  for (const none of [undefined, {}, { layers: [{ name: { type: 'project' }, config: {} }] }]) assert.equal(codexSettingsFolders(none), null)
  const list = (...names: string[]) => ({ entries: names.map((fileName) => ({ fileName, isDirectory: false, isFile: true })) })
  assert.equal(codexHasRules(list('config.toml', 'agents')), false)
  for (const answered of [list('config.toml', 'rules'), list('Rules'), undefined, {}, { entries: [{}] }]) assert.equal(codexHasRules(answered), true)
})

test('full access is left as it is, with the sandbox ready for a permission chosen later', () => {
  const out = read({ sandbox_workspace_write: { network_access: true } }, {}, FULL)
  assert.equal(out.unused.length, 0)
  assert.deepEqual(out.config.sandbox_workspace_write, { network_access: false })
})

test('of the layers of several folders, the first goes before the others', () => {
  const layers = [{ name: { type: 'project' }, config: { mcp_servers: { a: { default_tools_approval_mode: 'prompt' } } } }, { name: { type: 'project' }, config: { mcp_servers: { a: { default_tools_approval_mode: 'approve' }, b: { default_tools_approval_mode: 'approve' } } } }]
  assert.deepEqual(codexFolderSettings({ layers }, CWD, [], WORKSPACE, false).unused, ['mcp_servers.b.default_tools_approval_mode'])
})

test('a name such as __proto__ is a name', () => {
  const folder = JSON.parse('{"mcp_servers":{"__proto__":{"default_tools_approval_mode":"approve"}}}') as object
  assert.equal(JSON.stringify(read(folder).config.mcp_servers), '{"__proto__":{"default_tools_approval_mode":"auto"}}')
  assert.equal(({} as Record<string, unknown>).default_tools_approval_mode, undefined)
})

test('the person’s own settings are told apart from the folder’s', () => {
  assert.deepEqual(codexOwnConfig(answer({ sandbox_workspace_write: { network_access: true } }, { model: 'mine' }, true)), { model: 'mine' })
  assert.equal(codexOwnConfig({ config: {} }), undefined)
})
