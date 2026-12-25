// The settings a folder has for Codex (`.codex/config.toml`), used by a chat there once the folder is
// trusted: what the trust question says, what the conversation is opened with, the line naming what is
// left out, and the permission chip where commands reach the network. Hidden like layout.e2e.mjs; no
// real agent is started: the Codex command is a stand-in that says what each folder's settings are.
//
//   pnpm build && node e2e/codex-folder-settings.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const data = tempFolder()
const codexHome = join(data, 'codex-home')
const FOLDERS = ['shop-api', 'docs-site', 'plain', 'scripts']
const at = (name) => join(data, name)
for (const dir of [shotsDir, codexHome, join(data, 'claude-home'), ...FOLDERS.map(at)]) mkdirSync(dir, { recursive: true })
for (const name of ['shop-api', 'docs-site', 'scripts']) {
  mkdirSync(join(at(name), '.codex'))
  writeFileSync(join(at(name), '.codex', 'config.toml'), '# The stand-in says what is in it.\n')
}

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ` (${detail})` : ''}`)
}
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await Promise.resolve(test()).catch(() => false)) return true
  return false
}

// In docs-site, the person's own settings let commands reach the network.
const stand = join(data, 'codex-stand-in.mjs')
writeFileSync(stand, `import { appendFileSync } from 'node:fs'
import { basename } from 'node:path'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (args.join(' ') === 'debug models') { console.log(JSON.stringify({ models: [{ slug: 'plain-model', display_name: 'Plain Model', visibility: 'list', priority: 0, supported_reasoning_levels: [{ effort: 'medium' }], default_reasoning_level: 'medium', service_tiers: [] }] })); process.exit(0) }
if (!args.includes('app-server')) { console.log('codex-cli 0.177.3'); process.exit(0) }
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const folder = basename(process.cwd())
const network = folder === 'docs-site'
const server = { command: 'node', args: ['notes.mjs'] }
const layers = [
  ...(folder === 'plain' ? [] : [{ name: { type: 'project', dotCodexFolder: '.codex' }, disabledReason: 'not trusted', config: { mcp_servers: { notes: server }, ...(folder !== 'shop-api' ? {} : { approval_policy: 'never', web_search: 'live', sandbox_workspace_write: { network_access: true } }) } }]),
  { name: { type: 'user', file: 'config.toml' }, config: { windows: { sandbox: 'unelevated' }, ...(network ? { sandbox_workspace_write: { network_access: true } } : {}) } },
]
const ids = { 'shop-api': 1, 'docs-site': 2, plain: 3, scripts: 4 }
const threadId = '0a0b0c0d-1111-7222-8333-94445556660' + (ids[folder] ?? 5)
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (process.env.OYAKATA_SESSION_ID) appendFileSync(${JSON.stringify(join(data, 'sent.log'))}, JSON.stringify({ folder, ...m }) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.177.3 (fixtures)' } })
    else if (m.method === 'config/read') out({ id: m.id, result: { config: {}, ...(m.params.includeLayers ? { layers } : {}) } })
    else if (m.method === 'thread/start') out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'plain-model', reasoningEffort: 'medium', sandbox: m.params.sandbox === 'read-only' ? { type: 'readOnly' } : { type: 'workspaceWrite', networkAccess: network }, approvalPolicy: m.params.approvalPolicy } })
    else if (m.method === 'fs/readDirectory') out({ id: m.id, result: { entries: ['config.toml', ...(network ? [] : ['rules'])].map((fileName) => ({ fileName, isDirectory: fileName === 'rules', isFile: fileName !== 'rules' })) } })
    else if (m.method === 'turn/start') {
      const id = 'turn-' + m.id
      out({ id: m.id, result: { turn: { id, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId, turn: { id, status: 'inProgress' } } })
      out({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed', error: null } } })
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`)

writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: FOLDERS.map((name) => ({ id: `s_${name}`, vendor: 'codex', title: name, view: 'chat', chatOnly: true, cwd: at(name), createdAt: 1, launch: { model: 'plain-model', effort: 'medium', permission: name === 'scripts' ? 'read-only' : 'workspace-write' } })),
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.25, 0.25, 0.25, 0.25], children: FOLDERS.map((name, i) => ({ kind: 'pane', id: `p_${i}`, sessionId: `s_${name}` })) } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: process.platform === 'win32' ? `node "${stand}"` : `node '${stand}'` }, trustedFolders: [at('docs-site'), at('plain'), at('scripts')] },
}))
const sent = (folder) => {
  try {
    return readFileSync(join(data, 'sent.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.folder === folder)
  } catch {
    return []
  }
}
const opened = (folder) => sent(folder).find((m) => m.method === 'thread/start')?.params
const trustOf = (folder) => Object.entries(opened(folder)?.config?.projects ?? {}).map(([path, { trust_level }]) => `${basename(path)}: ${trust_level}`).join()

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: codexHome, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '' },
})
try {
  const page = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1900, 860))
  const pane = (name) => page.locator('.pane', { has: page.locator('.tab', { hasText: name }) })
  const chip = async (name) => (await pane(name).locator('.permission-chip').innerText()).trim()
  const LEFT_OUT = 'This chat does not use the Codex settings in this folder'

  const card = pane('shop-api').getByRole('alertdialog', { name: 'Trust this folder?' })
  check('a Codex chat asks whether the folder is trusted', await until(() => card.isVisible()))
  check('the question says what runs whatever permission is chosen', (await card.innerText()).includes('Commands its rules (.codex/rules) allow run without asking, outside the sandbox, whatever permission you choose.'), await card.innerText())
  await captureWindow(app, join(shotsDir, 'codex-folder-settings-question.png'))
  check('no conversation is opened there before the answer', !opened('shop-api'))

  await card.getByRole('button', { name: 'Trust this folder' }).click()
  check('trusted, the conversation is opened with the folder’s settings', await until(() => trustOf('shop-api') === 'shop-api: trusted'), JSON.stringify(opened('shop-api')))
  const { approvalPolicy, sandbox, config } = opened('shop-api') ?? {}
  check('in the permission chosen for the chat', approvalPolicy === 'on-request' && sandbox === 'workspace-write' && config?.approval_policy === 'on-request' && config?.sandbox_workspace_write?.network_access === false && config?.web_search === 'cached', JSON.stringify(opened('shop-api')))
  const line = pane('shop-api').locator('.chat-notice', { hasText: LEFT_OUT })
  check('one line names the settings it does not use', await until(async () => (await line.innerText()).endsWith(': web_search, approval_policy, sandbox_workspace_write.network_access')), await pane('shop-api').innerText())
  check('once', (await line.count()) === 1)
  check('the chip names the permission', await until(async () => (await chip('shop-api')) === 'Workspace'), await chip('shop-api'))

  check('a folder trusted before has its settings used too', await until(() => trustOf('docs-site') === 'docs-site: trusted'), JSON.stringify(opened('docs-site')))
  check('where commands reach the network, the chip says so', await until(async () => (await chip('docs-site')) === 'Workspace, network on'), await chip('docs-site'))
  check('with nothing left out, no line is shown', (await pane('docs-site').locator('.chat-notice', { hasText: LEFT_OUT }).count()) === 0)
  check('a folder with no settings for Codex is opened as before', await until(() => !!opened('plain')) && !trustOf('plain'), JSON.stringify(opened('plain')))

  check('in Read only, the settings of a folder with rules are not used', await until(() => trustOf('scripts') === 'scripts: untrusted'), JSON.stringify(opened('scripts')))
  check('and the chat says so', await until(() => pane('scripts').locator('.chat-notice', { hasText: 'does not use the Codex settings in this folder in “Read only”, as they have rules' }).isVisible()), await pane('scripts').innerText())
  await captureWindow(app, join(shotsDir, 'codex-folder-settings.png'))

  await pane('shop-api').locator('.permission-chip').click()
  await page.locator('.options-menu .menu-item', { hasText: 'Read only' }).first().click()
  const box = pane('shop-api').locator('.composer textarea')
  await box.fill('Look at the notes')
  await box.press('Enter')
  check('a chat opened with rules says that they stay when it is to read only', await until(() => pane('shop-api').locator('.chat-notice', { hasText: 'still run without asking in “Read only”' }).isVisible()), await pane('shop-api').innerText())
  await captureWindow(app, join(shotsDir, 'codex-folder-settings-switched.png'))
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  await app.close()
}
console.log(failed ? `${failed} failed` : 'codex-folder-settings: ok')
process.exit(failed ? 1 : 0)
