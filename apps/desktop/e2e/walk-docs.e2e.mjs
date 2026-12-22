// A walk through the docs' steps for the 0.2 features, on invented folders: it reports where a
// word of the docs finds nothing on the screen. Ends failed on purpose so the pictures come back.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shop = join(userData, 'shop')
const repo = (name) => {
  const dir = join(shop, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'README.md'), `# ${name}\n`)
  const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: dir, windowsHide: true })
  git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-q', '-m', 'first')
  return dir
}
const web = repo('web')
const api = repo('api')
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [{ id: 's_one', vendor: 'shell', cwd: web, title: 'Web', createdAt: 1 }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_one' } }],
  activeWorkbenchId: 'wb',
}))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const page = await app.firstWindow()
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 500))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
const dump = async (label, selector = 'body', max = 2500) => {
  const text = await page.locator(selector).first().innerText({ timeout: 5000 }).catch((e) => 'NO TEXT: ' + e.message.split('\n')[0])
  console.log(`--- ${label}\n${text.replace(/\n{2,}/g, '\n').slice(0, max)}`)
}
const step = async (name, fn) => {
  try { await fn(); console.log('OK   ' + name) } catch (e) { console.log('MISS ' + name + ' :: ' + e.message.split('\n')[0]) }
}
try {
  await page.locator('.sidebar').waitFor({ timeout: 30000 })
  await dump('first screen')
  await shot('walk-01-first.png')

  // 1. Other folders of a project: Settings -> Repository preferences -> Project -> Other folders
  await step('open settings with Ctrl+,', async () => { await page.keyboard.press('Control+,'); await page.getByText('Repository preferences').first().waitFor({ timeout: 8000 }) })
  await dump('settings', 'body', 3500)
  await shot('walk-02-settings.png')
  await step('Repository preferences: Project picker', async () => {
    const sec = page.getByText('Repository preferences').first()
    await sec.scrollIntoViewIfNeeded()
    await dump('around repository preferences', 'body', 200)
    const proj = page.getByRole('combobox', { name: /Project/ }).first()
    console.log('project combobox count', await page.getByRole('combobox', { name: /Project/ }).count())
    await proj.waitFor({ timeout: 4000 })
  })
  await step('Other folders: Add', async () => {
    const add = page.getByRole('button', { name: /Add folder|Add/ })
    console.log('add buttons', await add.allInnerTexts())
    await page.getByText('Other folders', { exact: true }).first().scrollIntoViewIfNeeded()
    await shot('walk-03-other-folders.png')
  })

  // 2. New session page and the Other agents folder
  await step('New session', async () => { await page.keyboard.press('Escape'); await page.keyboard.press('Control+n'); await page.locator('.new-page').waitFor({ timeout: 8000 }) })
  await dump('new session page', '.new-page', 3500)
  await shot('walk-04-new-session.png')
  await step('Other agents opens', async () => { await page.locator('details.other-agents summary').click(); await shot('walk-05-other-agents.png'); await dump('other agents', 'details.other-agents', 2000) })

  // 3. Bots
  await step('Bots group and New bot', async () => { await page.getByText('New bot').first().click({ timeout: 5000 }); await page.waitForTimeout(800) })
  await dump('after New bot', 'body', 3500)
  await shot('walk-06-new-bot.png')

  // 4. History
  await step('right sidebar with Ctrl+Shift+L', async () => { await page.keyboard.press('Escape'); await page.keyboard.press('Control+Shift+L'); await page.waitForTimeout(800) })
  await dump('right sidebar', 'body', 1500)
  await step('History tab', async () => { await page.getByRole('tab', { name: /History/ }).click({ timeout: 4000 }); await page.waitForTimeout(800) })
  await dump('history', 'body', 2500)
  await shot('walk-07-history.png')
} finally {
  console.log('FAIL walk ends failed on purpose so the pictures come back')
  await app.close()
  process.exit(1)
}
