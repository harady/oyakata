// End-to-end check of what Oyakata says while the computer runs out of memory: one line that leads to
// the list of what each session takes, where one of them can be stopped; Dismiss puts it away until
// there was enough again and an hour has passed. The computer's memory is not filled: the app is made to say that it is low.
//
// No real agent is started: Claude Code is a stand-in, and two of them hold memory as a build does.
//
//   pnpm build && node e2e/low-memory.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = resolve(appDir, '../../.scratch/e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const folder = (name) => {
  const path = join(userData, name)
  mkdirSync(path)
  return path
}
const holds = { frontend: 420, api: 160 }
const agent = join(userData, 'agent.mjs')
writeFileSync(agent, `
const args = process.argv.slice(2)
if (args[0] === 'auth') process.exit(0)
if (args.length === 1 && args[0] === '--version') { console.log('2.1.333 (Claude Code)'); process.exit(0) }
const held = Buffer.alloc((${JSON.stringify(holds)}[process.cwd().split(/[\\\\/]/).pop()] ?? 1) * 2 ** 20, 1)
console.log('stand-in ready')
setInterval(() => { held[0]++ }, 1000)
`)
const session = (id, name, title, createdAt) => ({ id, vendor: 'claude', cwd: folder(name), title, createdAt })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [session('s_docs', 'docs', 'Write the guide', 1), session('s_web', 'frontend', 'Build the page', 2), session('s_api', 'api', 'Fix the API', 3)],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.34, 0.33, 0.33], children: ['s_docs', 's_web', 's_api'].map((sessionId, i) => ({ kind: 'pane', id: `p_${i}`, sessionId })) } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node "${agent}"` } },
}))
const ja = process.env.OYAKATA_LANGUAGE === 'ja'
const app = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env: { ...process.env, CLAUDE_CONFIG_DIR: userData, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: ja ? 'ja' : 'en' } })
const page = await app.firstWindow()

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : `  (${detail})`}`)
}
const until = async (fn, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    if (await Promise.resolve().then(fn).catch(() => false)) return true
  }
  return false
}
const running = () => page.evaluate(async () => (await window.oyakata.sessionResources()).processes.map(({ id }) => id).sort().join())
const tell = (low) => app.evaluate(({ BrowserWindow }, low) => BrowserWindow.getAllWindows()[0].webContents.send('memory:low', low), low)
const shot = (name) => captureWindow(app, join(shotsDir, `${name}${ja ? '-ja' : ''}.png`))

try {
  await page.locator('.pane').first().waitFor({ timeout: 40_000 })
  check('the agents run', await until(async () => (await running()) === 's_api,s_docs,s_web', 60_000), await running())
  const bar = page.locator('.low-memory')
  const button = (en, inJa) => bar.getByRole('button', { name: ja ? inJa : en, exact: true })
  check('nothing is said while there is enough memory', (await bar.count()) === 0)

  if (!ja) await page.clock.install()
  await tell(true)
  check('low on memory, one line says so', await until(async () => (await bar.count()) === 1, 5_000))
  check('and it has its two buttons', (await bar.getByRole('button').count()) === 2, await bar.innerText())
  await shot('low-memory')

  await button('Resource manager', 'リソースマネージャー').click()
  const resources = page.locator('dialog.session-resources')
  const rows = () => resources.locator('tbody tr').evaluateAll((all) => all.map((row) => [...row.cells].map((cell) => cell.innerText.replace(/\s+/g, ' ').trim())))
  check('it leads to what each session takes, the heaviest first', await until(async () => {
    const list = await rows()
    return list.length === 3 && list.every((row) => /iB$/.test(row[2])) && list[0][0].startsWith('Build the page') && list[1][0].startsWith('Fix the API')
  }), JSON.stringify(await rows()))
  await shot('low-memory-list')
  if (!ja) {
    await resources.getByRole('button', { name: 'Stop Build the page' }).click()
    check('one of them is stopped there, the others go on', await until(async () => (await running()) === 's_api,s_docs'), await running())
    await resources.getByRole('button', { name: 'Close' }).click()
    check('still low, the line stays', (await bar.count()) === 1)
    await button('Dismiss', '閉じる').click()
    check('Dismiss puts it away', await until(async () => (await bar.count()) === 0, 5_000))
    await tell(true)
    await new Promise((r) => setTimeout(r, 500))
    check('and it stays away while the memory is low', (await bar.count()) === 0)
    await tell(false)
    await tell(true)
    await new Promise((r) => setTimeout(r, 500))
    check('low again within the hour, it is not said again', (await bar.count()) === 0)
    await page.clock.fastForward('01:01:00')
    check('after an hour it is', await until(async () => (await bar.count()) === 1, 5_000))
    await tell(false)
    check('and it goes by itself once there is enough', await until(async () => (await bar.count()) === 0, 5_000))
    await tell(true)
    check('low once more, it is said', await until(async () => (await bar.count()) === 1, 5_000))
    for (const id of ['s_api', 's_docs']) await page.evaluate((id) => window.oyakata.endProcess(id), id)
    check('with no session left running, there is nothing to stop and nothing is said', await until(async () => (await bar.count()) === 0), await running())
  }
} finally {
  check('the app closes', await closeApp(app, 'low memory'))
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exitCode = failed ? 1 : 0
