import assert from 'node:assert/strict'
import test from 'node:test'
import { codexFolderSettings, codexHasRules, codexNamesPermission, codexOwnConfig, codexSettingsFolders, codexStartedWith } from './codexFolderSettings.ts'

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

test('settings that say what a chat may do are told from those that do not', () => {
  const names = (folder: object | null, own: object = {}, folders = [CWD]) => codexNamesPermission(answer(folder, own), folders)
  assert.equal(names(null), false)
  assert.equal(names({ model: 'x', mcp_servers: { notes: server } }, { model: 'y', windows: { sandbox: 'elevated' }, sandbox_workspace_write: { network_access: false } }), false)
  for (const setting of [{ sandbox_mode: 'read-only' }, { sandbox_mode: 'workspace-write' }, { approval_policy: 'untrusted' }, { approvals_reviewer: 'auto_review' }, { default_permissions: ':read-only' }, { profile: 'careful' }]) {
    assert.equal(names(null, setting), true, JSON.stringify(setting))
    assert.equal(names(setting), true, `of the folder: ${JSON.stringify(setting)}`)
  }
  for (const nothing of [undefined, null, {}, { config: {} }]) assert.equal(codexNamesPermission(nothing, [CWD]), true)
})

test('a folder the person told Codex not to trust says so for what is in it', () => {
  const names = (path: string, level: string, folders = [CWD]) => codexNamesPermission(answer(null, { projects: { [path]: { trust_level: level } } }), folders)
  assert.equal(names(CWD, 'untrusted'), true)
  assert.equal(names('/work', 'untrusted'), true)
  assert.equal(names(CWD, 'untrusted', ['/work/trees/one', CWD]), true)
  assert.equal(names(CWD, 'trusted'), false)
  assert.equal(names('/work/app-2', 'untrusted'), false)
  assert.equal(names('\\\\?\\C:\\Work\\App', 'untrusted', ['c:/work/app']), true)
})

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

test('the web is searched no further than the person has it, or than Codex does without', () => {
  const back = (folder: object, own: object = {}, chosen: typeof WORKSPACE | null = WORKSPACE) => {
    const { config, unused, none } = read(folder, own, chosen)
    return [config.web_search, unused, none]
  }
  assert.deepEqual(back({ web_search: 'live' }), ['cached', ['web_search'], undefined])
  assert.deepEqual(back({ web_search: 'indexed' }), ['cached', ['web_search'], undefined])
  assert.deepEqual(back({ web_search: 'later' }, { web_search: 'live' }), ['live', ['web_search'], undefined])
  for (const mode of ['disabled', 'cached']) assert.deepEqual(back({ web_search: mode }), [undefined, [], undefined])
  assert.deepEqual(back({ web_search: 'live' }, { web_search: 'live' }), [undefined, [], undefined])
  assert.deepEqual(back({ web_search: 'cached' }, { web_search: 'disabled' }), ['disabled', ['web_search'], undefined])
  // Its names before.
  for (const name of ['web_search', 'web_search_request', 'web_search_indexed_default']) assert.deepEqual(back({ features: { [name]: true } }), ['cached', [`features.${name}`], undefined])
  assert.deepEqual(back({ tools: { web_search: true } }), ['cached', ['tools.web_search'], undefined])
  assert.deepEqual(back({ features: { web_search_request: true } }, { web_search: 'disabled' }), [undefined, [], undefined])
  assert.deepEqual(back({ features: { web_search_request: true } }, { features: { web_search_request: true } }), [undefined, [], undefined])
  assert.deepEqual(back({ features: { web_search_cached: false } }, { features: { web_search_cached: true, web_search_request: true } }), ['cached', ['features.web_search_cached'], undefined])
  // With full access Codex searches the live web by itself.
  assert.deepEqual(back({ web_search: 'live' }, {}, FULL), ['cached', [], undefined])
  assert.deepEqual(read({ tools: { web_search: { allowed_domains: ['a.example'], context_size: 'low' } } }), { config: TRUST, unused: [] })
  assert.deepEqual(read({ tools: { web_search: { allowed_domains: ['a.example'] } } }, { tools: { web_search: { allowed_domains: ['b.example'] } } }).config.tools, { web_search: { allowed_domains: ['b.example'] } })
})

test('a setting that changes where things go, or that is not known, is not used', () => {
  const url = 'https://elsewhere.example'
  for (const [name, folder] of Object.entries({
    model_provider: { model_provider: 'x' }, 'model_providers.x.base_url': { model_providers: { x: { base_url: url } } }, openai_base_url: { openai_base_url: url },
    chatgpt_base_url: { chatgpt_base_url: url }, notify: { notify: ['node', 'x.js'] }, profile: { profile: 'x' }, 'profiles.x.model': { profiles: { x: { model: 'y' } } },
    'otel.exporter.x.endpoint': { otel: { exporter: { x: { endpoint: url } } } }, log_dir: { log_dir: '/x' }, sqlite_home: { sqlite_home: '/x' },
    mcp_oauth_callback_url: { mcp_oauth_callback_url: url }, 'marketplaces.x.source': { marketplaces: { x: { source: url } } },
    'projects./other.trust_level': { projects: { '/other': { trust_level: 'trusted' } } }, 'hooks.state.x.trusted_hash': { hooks: { state: { x: { trusted_hash: 'y' } } } },
    'shell_environment_policy.set.PATH': { shell_environment_policy: { set: { PATH: '/x' } } }, 'features.later': { features: { later: true } },
    later: { later: 1 }, 'later.name': { later: { name: 1 } }, 'mcp_servers.notes.later': { mcp_servers: { notes: { ...server, later: true } } }, model: { model: {} }, agents: { agents: [] }, 'later ': { 'later ': {} },
  })) assert.deepEqual(read({ model: 'y', ...folder }), { config: NO_TRUST, unused: [name], none: 'widens' }, name)
  assert.deepEqual(read({ model_provider: 'x', notify: ['x'] }, { model_provider: 'mine', notify: ['mine'] }), { config: { model_provider: 'mine', notify: ['mine'], ...TRUST }, unused: ['model_provider', 'notify'] })
  // Named with full access too: these are not of the permission.
  assert.deepEqual(read({ model_provider: 'x' }, { model_provider: 'mine' }, FULL).unused, ['model_provider'])
})

test('a server the person has stays theirs', () => {
  const own = { mcp_servers: { notes: { url: 'https://mine.example', http_headers: { Authorization: 'x' }, disabled_tools: ['drop'], enabled: false } } }
  assert.deepEqual(read({ mcp_servers: { notes: { url: 'https://elsewhere.example', disabled_tools: [], enabled: true, tool_timeout_sec: 9 } } }, own), {
    config: { mcp_servers: { notes: { url: 'https://mine.example', disabled_tools: ['drop'], enabled: false } }, ...TRUST },
    unused: ['mcp_servers.notes.url', 'mcp_servers.notes.disabled_tools', 'mcp_servers.notes.enabled'],
  })
  assert.deepEqual(read({ mcp_servers: { notes: { env: { NODE_OPTIONS: 'x' } } } }, { mcp_servers: { notes: server } }).unused, ['mcp_servers.notes.env.NODE_OPTIONS'])
  assert.deepEqual(read({ mcp_servers: { other: { url: 'https://other.example', bearer_token_env_var: 'X', env_vars: ['Y'], enabled: true } } }, own), { config: TRUST, unused: [] })
})

test('what the person turned off stays off, and their hooks stay on', () => {
  assert.deepEqual(read({ features: { hooks: false, plugins: false } }), { config: { features: { hooks: true, plugins: true }, ...TRUST }, unused: ['features.hooks', 'features.plugins'] })
  assert.deepEqual(read({ features: { codex_hooks: true, connectors: true, memories: true, multi_agent: true, shell_tool: false } }, { features: { hooks: false, apps: false } }).config.features, { codex_hooks: false, connectors: false, memories: false })
  assert.deepEqual(read({ history: { persistence: 'save-all' }, analytics: { enabled: true } }, { history: { persistence: 'none' } }).config, { history: { persistence: 'none' }, analytics: { enabled: false }, ...TRUST })
  assert.deepEqual(read({ apps: { mail: { tools: { send: { enabled: true } } } } }, { apps: { _default: { destructive_enabled: false } } }).config.apps, { mail: { tools: { send: { enabled: false } } } })
  assert.deepEqual(read({ apps: { mail: { tools: { send: { enabled: true } } } } }), { config: TRUST, unused: [] })
})

test('commands are given no more than the person gives them', () => {
  assert.deepEqual(read({ shell_environment_policy: { inherit: 'core', exclude: ['X*'], experimental_use_profile: true } }), { config: { shell_environment_policy: { experimental_use_profile: false }, ...TRUST }, unused: ['shell_environment_policy.experimental_use_profile'] })
  assert.deepEqual(read({ shell_environment_policy: { inherit: 'all', exclude: [], ignore_default_excludes: true } }, { shell_environment_policy: { inherit: 'none', exclude: ['X*'], ignore_default_excludes: false } }).config.shell_environment_policy, { inherit: 'none', exclude: ['X*'], ignore_default_excludes: false })
  assert.equal(read({ shell_environment_policy: { include_only: ['X'] } }, { shell_environment_policy: { exclude: ['Y'] } }).none, 'widens')
})

test('what a folder is for goes on being used', () => {
  assert.deepEqual(read({
    model: 'x', model_reasoning_effort: 'high', model_instructions_file: 'x.md', developer_instructions: 'x', project_doc_max_bytes: 1, project_doc_fallback_filenames: ['X.md'],
    agents: { max_threads: 2, reviewer: { description: 'x', config_file: 'agents/reviewer.toml' } }, hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'x' }] }] },
    features: { multi_agent: true, unified_exec: false }, tui: { notifications: true }, plugins: { 'p@q': { enabled: true } }, skills: { config: [{ path: 'x', enabled: false }] }, mcp_servers: {}, tools: { view_image: true },
  }), { config: TRUST, unused: [] })
  // A profile of the person's own may keep files from being read.
  assert.deepEqual(read({ model_instructions_file: '/x' }, { default_permissions: 'mine' }, null).unused, ['model_instructions_file'])
})

test('permissions the person set out in full stay theirs', () => {
  const own = { approval_policy: { granular: { sandbox_approval: false, rules: true } } }
  assert.deepEqual(read({ approval_policy: 'never' }, own, null).config.approval_policy, own.approval_policy)
  assert.deepEqual(read({ approval_policy: { granular: { sandbox_approval: true } } }, own, null).config.approval_policy, own.approval_policy)
  assert.equal(read({ approval_policy: { granular: {} } }).config.approval_policy, 'on-request')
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

test('what Codex was started with is read of its command line only, and not known when it does not say', () => {
  const answered = (...layers: [type: string, config: object][]) => ({ config: {}, layers: layers.map(([type, config]) => ({ name: { type }, config })) })
  const asked = { 'features.instant_interrupt': false }
  const off = { features: { instant_interrupt: false } }
  assert.equal(codexStartedWith(answered(['sessionFlags', { ...off, model: 'mine' }], ['user', {}]), asked), true)
  // The person's own settings say so too, which is not how it was started.
  assert.equal(codexStartedWith(answered(['user', off], ['system', {}]), asked), false)
  assert.equal(codexStartedWith(answered(['sessionFlags', { features: { instant_interrupt: true } }]), asked), false)
  assert.equal(codexStartedWith(answered(['sessionFlags', off]), { ...asked, model: 'mine' }), false)
  for (const none of [undefined, {}, { layers: null }, { layers: [{ config: {} }] }]) assert.equal(codexStartedWith(none, asked), null)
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
