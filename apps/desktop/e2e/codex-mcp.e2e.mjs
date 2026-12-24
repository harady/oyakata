// Codex's MCP servers in the settings: listed, added, turned off, removed and signed in to, each through
// Codex itself (a stand-in here, see fakeCodexMcp.mjs). The app writes no settings file of Codex's.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
const project = join(userData, 'shop-api')
const codexHome = join(userData, 'codex-home')
const bin = join(userData, 'bin')
for (const path of [shotsDir, join(project, '.codex'), codexHome, bin, join(userData, 'claude-home')]) mkdirSync(path, { recursive: true })
writeFileSync(join(project, '.codex', 'config.toml'), '[mcp_servers.staging-db]\ncommand = "node"\n')
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_shell', vendor: 'shell', cwd: project, title: 'Shell', createdAt: 0 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_shell' } }],
  activeWorkbenchId: 'wb_main',
}))
const held = join(userData, 'codex-mcp.json')
const start = {
  version: 1,
  projectFolder: join(project, '.codex'),
  user: {
    docs: { command: 'npx', args: ['-y', 'docs-server'], env: { DOCS_KEY: 'made-up-secret' } },
    tickets: { url: 'https://mcp.example.com/tickets', http_headers: { 'X-Key': 'made-up-secret' } },
  },
  project: { 'staging-db': { command: 'node', args: ['tools/db-server.js'] } },
  auth: { tickets: 'not_logged_in' },
  asked: [],
}
writeFileSync(held, JSON.stringify(start))
const now = () => JSON.parse(readFileSync(held, 'utf8'))

copyFileSync(join(appDir, 'e2e', 'fakeCodexMcp.mjs'), join(bin, 'fake-codex.mjs'))
writeFileSync(join(bin, process.platform === 'win32' ? 'codex.cmd' : 'codex'),
  process.platform === 'win32' ? '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\fake-codex.mjs" %*\r\n' : `#!/bin/sh\nexec node '${join(bin, 'fake-codex.mjs')}' "$@"\n`,
  { mode: 0o755 })
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
}
const until = async (test, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await test()) return true
  return false
}

async function open(language, words, trusted = '1') {
  const app = await electron.launch({
    executablePath: createRequire(join(appDir, 'package.json'))('electron'),
    args: [appDir],
    env: {
      ...process.env, [pathKey]: `${bin}${process.platform === 'win32' ? ';' : ':'}${process.env[pathKey] ?? ''}`,
      OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, OYAKATA_TRUST_ALL_FOLDERS: trusted,
      FAKE_CODEX_MCP: held, CODEX_HOME: codexHome, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'),
    },
  })
  const page = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1180, 900))
  await page.getByRole('button', { name: words.settings, exact: true }).click()
  const modal = page.locator('.modal.settings')
  await modal.locator('.settings-nav').getByRole('button', { name: words.agents, exact: true }).click()
  await modal.getByRole('button', { name: words.tools }).click()
  const panel = modal.locator('.codex-mcp')
  await panel.waitFor()
  const row = (name) => panel.locator('.mcp-rows li', { has: page.getByText(name, { exact: true }) })
  const shot = async (name, at = panel) => {
    await at.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await page.waitForTimeout(300)
    const b64 = await app.evaluate(async ({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents
      wc.invalidate()
      await new Promise((r) => setTimeout(r, 400))
      return (await wc.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, `codex-mcp-${name}-${language}.png`), Buffer.from(b64, 'base64'))
  }
  return { app, page, panel, row, shot }
}

const EN = { settings: 'Settings', agents: 'Agents', tools: 'Show project tools' }
let one = await open('en', EN)
try {
  const { panel, row, shot } = one
  const press = (name, button) => row(name).getByRole('button', { name: button, exact: true }).click()
  const state = (name) => row(name).locator('.mcp-state').innerText()
  check('what a change reaches is said before anything is pressed', (await panel.innerText()).includes('in every folder'))
  check('Codex is not asked until then', now().asked.length === 0, JSON.stringify(now().asked))

  await panel.getByRole('button', { name: 'Show servers' }).click()
  await row('docs').waitFor()
  check('its servers are listed, on or off', await state('docs') === 'On' && await state('tickets') === 'Sign-in needed', await panel.innerText())
  check('looking changes nothing', now().asked.join() === 'mcp list --json', JSON.stringify(now().asked))
  check('those of every folder are told from the ones of the project',
    (await row('docs').innerText()).includes('Every folder') && (await row('staging-db').innerText()).includes('This project'))
  check('one of the project has its file to open, and nothing that changes it',
    (await row('staging-db').getByRole('button').allInnerTexts()).join() === 'Open file')
  check('the values of variables and headers do not reach the page', !(await one.page.content()).includes('made-up-secret') &&
    !JSON.stringify(await one.page.evaluate((folder) => window.oyakata.codexMcpList(folder), project)).includes('made-up-secret'))
  await shot('list')

  await press('docs', 'Turn off')
  check('one is turned off', await until(async () => await state('docs') === 'Off'))
  const wrote = now().asked.findLast((asked) => asked.edits)
  check('by that one key, and only if nothing else changed the file', JSON.stringify(wrote) ===
    JSON.stringify({ edits: [{ keyPath: 'mcp_servers."docs".enabled', value: false, mergeStrategy: 'upsert' }], expectedVersion: 'v1' }), JSON.stringify(wrote))
  await press('docs', 'Turn on')
  check('and on again', await until(async () => await state('docs') === 'On'))

  await press('tickets', 'Sign in')
  check('signing in is left to Codex', await until(async () => await state('tickets') === 'On') && now().asked.includes('mcp login tickets'))
  await press('tickets', 'Sign out')
  check('and so is signing out', await until(async () => await state('tickets') === 'Sign-in needed'))

  await panel.getByText('Add a server', { exact: true }).click()
  const fill = (label, text) => panel.getByLabel(label, { exact: true }).fill(text)
  const add = () => panel.getByRole('button', { name: 'Add server', exact: true }).click()
  const said = (text) => until(async () => (await panel.getByRole('alert').innerText().catch(() => '')).includes(text))
  await fill('Name', 'docs')
  await fill('Command', 'node')
  await fill('Arguments', 'server.js "two words"')
  await fill('Names of variables to pass on', 'API_KEY=made-up-secret')
  await add()
  check('a value is refused where a name is asked for', await said('not their values') && !JSON.stringify(now().user).includes('two words'))
  await fill('Names of variables to pass on', 'API_KEY OTHER_KEY')
  await add()
  check('one of the same name is not written over', await said('already set up') && now().user.docs.command === 'npx')
  check('that is said beside the button, and so is what adding one reaches', (await panel.locator('.mcp-add').innerText()).includes('already set up') && (await panel.locator('.mcp-add').innerText()).includes('in every folder'))
  await shot('add', panel.locator('.mcp-add'))
  await fill('Name', 'my.notes')
  await add()
  await row('my.notes').waitFor()
  check('a new one is added, with the names of its variables', JSON.stringify(now().user['my.notes']) ===
    JSON.stringify({ command: 'node', args: ['server.js', 'two words'], env_vars: ['API_KEY', 'OTHER_KEY'] }), JSON.stringify(now().user['my.notes']))
  await panel.getByLabel('Kind', { exact: true }).selectOption('http')
  await fill('Name', 'search')
  await fill('Address', 'https://mcp.example.com/search')
  await fill('Name of the variable with the token', 'SEARCH_TOKEN')
  await add()
  await row('search').waitFor()
  check('and one with an address', JSON.stringify(now().user.search) === JSON.stringify({ url: 'https://mcp.example.com/search', bearer_token_env_var: 'SEARCH_TOKEN' }))

  // A hidden window keeps its questions for the check to read, and says yes unless told not to (see main.tsx).
  await one.page.evaluate(() => { globalThis.oyakataTestDialogs.length = 0; globalThis.oyakataTestSayNoTo = 'my.notes' })
  const questions = () => one.page.evaluate(() => globalThis.oyakataTestDialogs)
  await press('my.notes', 'Remove')
  check('removing one asks first, and says it is for every folder', await until(async () => (await questions()).length === 1) && (await questions())[0].includes('"my.notes"') && (await questions())[0].includes('every folder'), (await questions()).join())
  await one.page.waitForTimeout(500)
  check('and does nothing when the answer is no', 'my.notes' in now().user && await row('my.notes').count() === 1)
  await one.page.evaluate(() => { globalThis.oyakataTestSayNoTo = null })
  await press('my.notes', 'Remove')
  check('one is removed, and the others stay', await until(async () => await row('my.notes').count() === 0) && Object.keys(now().user).join() === 'docs,tickets,search')

  writeFileSync(held, JSON.stringify({ ...now(), refuse: 'TOKEN = "made-up-secret"' }))
  await press('search', 'Remove')
  check('a refusal is told without the words of Codex, which can hold a value', await said('could not be made') && !(await one.page.content()).includes('made-up-secret'))
  check('and nothing was changed', 'search' in now().user && await row('search').count() === 1)
  writeFileSync(held, JSON.stringify({ ...now(), refuse: undefined, lost: true }))
  await press('search', 'Turn off')
  check('after a change that was made though its answer failed, the list says how it is now', await until(async () => await state('search') === 'Off') && await said('could not be made'), await panel.innerText())
  check("the app itself wrote nothing in Codex's folder", !readdirSync(codexHome).includes('config.toml'), readdirSync(codexHome).join())
} finally {
  await one.app.close()
}

writeFileSync(held, JSON.stringify(start))
one = await open('en', EN, '')
try {
  await one.panel.getByRole('button', { name: 'Show servers' }).click()
  check('Codex is not run in a folder that is not trusted', await until(async () => (await one.panel.innerText()).includes('not trusted yet')) && now().asked.length === 0)
} finally {
  await one.app.close()
}

one = await open('ja', { settings: '設定', agents: 'エージェント', tools: 'プロジェクトのツールを一覧表示' })
try {
  await one.panel.getByRole('button', { name: 'サーバーの一覧を表示' }).click()
  await one.row('docs').waitFor()
  await one.row('docs').getByRole('button', { name: 'オフにする' }).click()
  check('in Japanese too', await until(async () => await one.row('docs').locator('.mcp-state').innerText() === 'オフ'))
  await one.shot('list')
  await one.panel.getByText('サーバーを追加', { exact: true }).first().click()
  await one.panel.getByLabel('名前', { exact: true }).fill('docs')
  await one.panel.getByLabel('コマンド', { exact: true }).fill('npx')
  await one.panel.getByRole('button', { name: 'サーバーを追加', exact: true }).click()
  await one.panel.getByRole('alert').waitFor()
  await one.shot('add', one.panel.locator('.mcp-add'))
} finally {
  await one.app.close()
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
