// End-to-end check of where web links open: the first plain press on one in a chat asks, the answer
// is kept in the settings, and it is not asked again, after a restart either.
//
//   pnpm build && pnpm e2e link-place
//
// Runs hidden: what would open outside the app is only recorded.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const folder = join(userData, 'site')
const config = join(userData, 'claude-home')
mkdirSync(folder)
mkdirSync(join(config, 'projects', 'e2e'), { recursive: true })

// The chat's agent: it answers the questions of the start and waits.
const agent = join(userData, 'stand-in.mjs')
writeFileSync(agent, `
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('2.1.348 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true })); process.exit(0) }
if (!args.includes('--input-format')) process.exit(0)
const tell = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.type === 'control_request') tell({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [] } } })
  }
})
`)

const link = 'http://127.0.0.1:9/shop'
const id = '11111111-2222-4333-8444-000000000001'
writeFileSync(join(config, 'projects', 'e2e', `${id}.jsonl`), [
  { type: 'user', uuid: 'u1', message: { role: 'user', content: 'Start the development server' } },
  { type: 'assistant', uuid: 'a1', message: { role: 'assistant', content: [{ type: 'text', text: `It is at [the shop](${link}).` }] } },
].map((l) => JSON.stringify(l) + '\n').join(''))
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_1', vendor: 'claude', cwd: folder, title: 'Shop', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: id }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_1' } }],
  activeWorkbenchId: 'wb_main',
  settings: { trustedFolders: [folder], commands: { claude: `node '${agent}'` } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 15000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).settings?.browserLinksInApp

let app
let page
const start = async () => {
  app = await electron.launch({
    executablePath: createRequire(join(appDir, 'package.json'))('electron'),
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: config },
  })
  page = await app.firstWindow()
  await page.locator('.md a', { hasText: 'the shop' }).waitFor({ timeout: 40000 })
}
const press = (options) => page.locator('.md a', { hasText: 'the shop' }).click(options)
const question = () => page.getByRole('dialog', { name: 'Where should web links open?' })
const outside = () => app.evaluate(() => globalThis.oyakataTestOpened)
const forget = () => app.evaluate(() => { globalThis.oyakataTestOpened = undefined })

try {
  await start()
  await press()
  check('the first press on a web link asks where', await until(() => question().isVisible()))
  await app.evaluate(async ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.invalidate())
  writeFileSync(join(shotsDir, 'link-place.png'), Buffer.from(await app.evaluate(async ({ BrowserWindow }) => {
    await new Promise((r) => setTimeout(r, 400))
    return (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')
  }), 'base64'))
  await page.keyboard.press('Escape')
  check('Esc opens nothing', await until(async () => !(await question().isVisible())) && (await outside()) === undefined && (await page.locator('webview').count()) === 0)
  await press()
  check('and the next press asks again', await until(() => question().isVisible()))
  await question().getByRole('button', { name: 'System browser' }).click()
  check('the answer opens the link pressed', await until(async () => (await outside()) === link), String(await outside()))
  check('and is kept, the system’s too', await until(() => saved() === false), String(saved()))
  await forget()
  await press()
  check('it is not asked again', await until(async () => (await outside()) === link) && !(await question().isVisible()))
  await app.close()
  await start()
  await press()
  check('after a restart either', await until(async () => (await outside()) === link) && !(await question().isVisible()))
  await press({ modifiers: ['Shift'] })
  check('Shift+click goes on to the other browser', await until(async () => (await page.locator('webview').count()) === 1))
} finally {
  await app?.close()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
