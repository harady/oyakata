// A new Codex chat in a folder the person trusts, with no permission chosen: it begins as a workspace, the
// chip says so, and it stays one after the app starts again. Where Codex's settings say what it may do, and
// in a chat begun before, that is left as it is. Hidden like layout.e2e.mjs; no real agent is started: the
// Codex command is a stand-in.
//
//   pnpm build && node e2e/codex-trusted-workspace.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const data = tempFolder()
const codexHome = join(data, 'codex-home')
// `old` has a chat begun before; in `set`, the person's own settings of Codex name a permission.
const FOLDERS = ['new-app', 'set-app', 'old-app']
const at = (name) => join(data, name)
for (const dir of [shotsDir, codexHome, join(data, 'claude-home'), at('repo-app'), ...FOLDERS.map(at)]) mkdirSync(dir, { recursive: true })
// `tree-app` is a worktree, trusted in the app, of `repo-app`, which Codex has as not trusted.
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: at('repo-app'), windowsHide: true, stdio: 'ignore' })
git('init', '-q', '-b', 'main')
git('commit', '-q', '--allow-empty', '-m', 'first')
git('worktree', 'add', '-q', '-b', 'tree', at('tree-app'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ` (${detail})` : ''}`)
}
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await Promise.resolve(test()).catch(() => false)) return true
  return false
}

const stand = join(data, 'codex-stand-in.mjs')
writeFileSync(stand, `import { appendFileSync } from 'node:fs'
import { basename } from 'node:path'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (args.join(' ') === 'debug models') { console.log(JSON.stringify({ models: [{ slug: 'plain-model', display_name: 'Plain Model', visibility: 'list', priority: 0, supported_reasoning_levels: [{ effort: 'medium' }], default_reasoning_level: 'medium', service_tiers: [] }] })); process.exit(0) }
if (!args.includes('app-server')) { console.log('codex-cli 0.180.0'); process.exit(0) }
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const folder = basename(process.cwd())
const own = { windows: { sandbox: 'unelevated' }, ...(folder === 'set-app' ? { sandbox_mode: 'read-only' } : {}), projects: { [${JSON.stringify(at('repo-app'))}]: { trust_level: 'untrusted' } } }
const ids = { 'new-app': 1, 'set-app': 2, 'old-app': 3, 'tree-app': 4 }
const threadId = '0a0b0c0d-1111-7222-8333-94445556661' + (ids[folder] ?? 5)
const types = { 'read-only': 'readOnly', 'workspace-write': 'workspaceWrite', 'danger-full-access': 'dangerFullAccess' }
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (process.env.OYAKATA_SESSION_ID) appendFileSync(${JSON.stringify(join(data, 'sent.log'))}, JSON.stringify({ folder, ...m }) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.180.0 (fixtures)' } })
    else if (m.method === 'config/read') out({ id: m.id, result: { config: {}, ...(m.params.includeLayers ? { layers: [{ name: { type: 'user', file: 'config.toml' }, config: own }] } : {}) } })
    else if (m.method === 'configRequirements/read') out({ id: m.id, result: { requirements: null } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'plain-model', reasoningEffort: 'medium', sandbox: { type: types[m.params.sandbox ?? 'read-only'] }, approvalPolicy: m.params.approvalPolicy ?? 'on-request', approvalsReviewer: 'user' } })
    else if (m.method === 'turn/start') {
      const id = 'turn-' + m.id
      out({ id: m.id, result: { turn: { id, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId, turn: { id, status: 'inProgress' } } })
      out({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed', error: null } } })
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`)

const stateFile = join(data, 'state.json')
const shell = (name) => ({ id: `s_${name}_shell`, vendor: 'shell', title: `${name} shell`, cwd: at(name), createdAt: 1 })
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [shell('new-app'), shell('set-app'), shell('tree-app'), { id: 's_old', vendor: 'codex', title: 'Begun before', view: 'chat', chatOnly: true, cwd: at('old-app'), createdAt: 1, lastActiveAt: 1, vendorSessionId: '0a0b0c0d-1111-7222-8333-944455566613' }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_old' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: process.platform === 'win32' ? `node "${stand}"` : `node '${stand}'` }, trustedFolders: [at('set-app'), at('old-app'), at('tree-app')] },
}))
const saved = () => JSON.parse(readFileSync(stateFile, 'utf8'))
const chatIn = (name) => saved().sessions.find((s) => s.vendor === 'codex' && s.cwd === at(name))
const sent = (folder, method) => {
  const lines = existsSync(join(data, 'sent.log')) ? readFileSync(join(data, 'sent.log'), 'utf8').split('\n').filter(Boolean) : []
  return lines.map((l) => JSON.parse(l)).filter((m) => m.folder === folder && m.method === method).map((m) => m.params)
}

const launch = () => electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: codexHome, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '', OYAKATA_KEEP_SESSIONS: '0' },
})
let app = await launch()
try {
  let page = await app.firstWindow()
  const chip = async () => (await page.locator('.pane .permission-chip:visible').first().innerText()).trim()
  const newChat = async (name) => {
    await page.getByRole('button', { name: 'New session', exact: true }).first().click()
    await page.getByRole('radio', { name: /^Codex/ }).click()
    await page.getByRole('radio', { name: new RegExp(`^${name}`) }).click()
    await page.getByRole('button', { name: /^Start chat/ }).click()
  }

  check('a chat begun before goes on with what Codex’s settings say', await until(() => sent('old-app', 'thread/resume').length === 1) && sent('old-app', 'thread/resume')[0].sandbox === undefined, JSON.stringify(sent('old-app', 'thread/resume')))
  check('and its chip says so', await until(async () => (await chip()) === 'Read only'), await chip())

  await newChat('new-app')
  const card = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  check('a new chat asks whether its folder is trusted', await until(() => card.isVisible()))
  check('no conversation begins before the answer', sent('new-app', 'thread/start').length === 0)
  await card.getByRole('button', { name: 'Trust this folder' }).click()
  check('trusted, its conversation begins as a workspace that asks for more', await until(() => sent('new-app', 'thread/start').length === 1) && ((p) => p.sandbox === 'workspace-write' && p.approvalPolicy === 'on-request' && p.approvalsReviewer === 'user')(sent('new-app', 'thread/start')[0]), JSON.stringify(sent('new-app', 'thread/start')))
  check('the chip says Workspace', await until(async () => (await chip()) === 'Workspace'), await chip())
  const box = page.locator('.composer textarea:visible').first()
  await box.fill('Add a page')
  await box.press('Enter')
  check('its turn runs in it', await until(() => sent('new-app', 'turn/start').length === 1) && sent('new-app', 'turn/start')[0].sandboxPolicy === undefined, JSON.stringify(sent('new-app', 'turn/start')))
  await captureWindow(app, join(shotsDir, 'codex-trusted-workspace.png'))
  check('it is kept with the chat, as a permission nobody chose', await until(() => chatIn('new-app')?.launch?.permission === 'workspace-write') && chatIn('new-app').chosenPermission === undefined && chatIn('new-app').workspaceIfTrusted === undefined, JSON.stringify(chatIn('new-app')))

  await newChat('set-app')
  check('where Codex’s settings name a permission, that one counts', await until(() => sent('set-app', 'thread/start').length === 1) && sent('set-app', 'thread/start')[0].sandbox === undefined, JSON.stringify(sent('set-app', 'thread/start')))
  check('and the chip says that one', await until(async () => (await chip()) === 'Read only'), await chip())

  await newChat('tree-app')
  check('a worktree of a repository Codex has as not trusted begins as its settings say', await until(() => sent('tree-app', 'thread/start').length === 1) && sent('tree-app', 'thread/start')[0].sandbox === undefined, JSON.stringify(sent('tree-app', 'thread/start')))
  check('and its chip says so too', await until(async () => (await chip()) === 'Read only'), await chip())

  await until(() => !!chatIn('set-app')?.vendorSessionId && chatIn('set-app').workspaceIfTrusted === undefined)
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  await page.locator('.tab', { hasText: 'new-app' }).first().click()
  check('after the app starts again it is a workspace still', await until(() => sent('new-app', 'thread/resume').length > 0) && sent('new-app', 'thread/resume')[0].sandbox === 'workspace-write', JSON.stringify(sent('new-app', 'thread/resume')))
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  await app.close()
}
console.log(failed ? `${failed} failed` : 'codex-trusted-workspace: ok')
process.exit(failed ? 1 : 0)
