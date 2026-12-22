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
const claudeHome = join(userData, 'claude-home')
const past = (id, folder, ask, answer, minutes) => {
  const dir = join(claudeHome, 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const at = (m) => new Date(Date.now() - m * 60000).toISOString()
  const lines = [
    { type: 'user', uuid: id + 'u', sessionId: id, cwd: folder, gitBranch: 'main', timestamp: at(minutes), message: { role: 'user', content: ask } },
    { type: 'assistant', uuid: id + 'a', sessionId: id, cwd: folder, gitBranch: 'main', timestamp: at(minutes - 1), message: { id: 'msg_' + id, role: 'assistant', model: 'fixture', content: [{ type: 'text', text: answer }] } },
  ]
  writeFileSync(join(dir, id + '.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
}
past('11111111-1111-4111-8111-111111111111', web, 'Plan the checkout page', 'The onboarding banner goes above the cart.', 90)
past('22222222-2222-4222-8222-222222222222', api, 'Add the orders endpoint', 'Done: orders are listed newest first.', 60)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [{ id: 's_one', vendor: 'shell', cwd: web, title: 'Web', createdAt: 1 }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_one' } }],
  activeWorkbenchId: 'wb',
}))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: claudeHome, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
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

  // 1. Other folders of a project
  await step('open settings with Ctrl+,', async () => { await page.keyboard.press('Control+,'); await page.getByRole('button', { name: /^New sessions$/ }).or(page.getByText('New sessions', { exact: true })).first().waitFor({ timeout: 8000 }) })
  await step('New sessions tab', async () => { await page.getByText('New sessions', { exact: true }).first().click(); await page.waitForTimeout(800) })
  await dump('settings: New sessions', 'body', 6000)
  await shot('walk-02-settings-new-sessions.png')
  await step('Other folders row', async () => {
    const row = page.getByText('Other folders', { exact: true }).first()
    await row.scrollIntoViewIfNeeded({ timeout: 5000 })
    await shot('walk-03-other-folders.png')
  })
  // Settings -> Agents -> Other agents -> Add your own
  await step('Agents tab', async () => { await page.getByText('Agents', { exact: true }).first().click(); await page.waitForTimeout(800) })
  await dump('settings: Agents', 'body', 6000)
  await step('Other agents folded: open and Add your own', async () => {
    await page.locator('summary', { hasText: 'Other agents' }).first().click()
    await page.waitForTimeout(500)
    const add = page.getByRole('button', { name: 'Add your own' })
    console.log('Add your own disabled with empty fields:', await add.isDisabled())
    await page.getByLabel('Name', { exact: true }).last().fill('Mytool')
    await page.getByLabel('Command', { exact: true }).last().fill('mytool --flag')
    await add.click({ timeout: 4000 })
    await page.waitForTimeout(600)
    const row = page.locator('div', { has: page.getByText('Mytool', { exact: true }) }).last()
    await page.getByLabel('Chat command (ACP, experimental)').last().fill('mytool acp')
    await page.getByLabel('Chat command (ACP, experimental)').last().press('Enter')
    await page.getByText('Mytool', { exact: true }).last().scrollIntoViewIfNeeded()
    await page.waitForTimeout(500)
    await shot('walk-03b-add-your-own.png')
  })
  await dump('settings other agents after adding', 'details:has(summary:has-text("Other agents"))', 6000)
  await dump('after Add your own', 'details:has(summary:has-text("Other agents"))', 4000)
  await page.waitForTimeout(300)
  console.log('inputs after add:', await page.locator('details:has(summary:has-text("Other agents")) input').evaluateAll((els) => els.map((e) => (e.placeholder || e.getAttribute('aria-label') || e.name || e.type))))

  // 2. New session page
  await step('New session', async () => { await page.keyboard.press('Escape'); await page.keyboard.press('Control+n'); await page.locator('.new-page').waitFor({ timeout: 8000 }) })
  await shot('walk-04-new-session.png')

  // 3. Bots
  await step('New bot', async () => { await page.getByText('New bot').first().click({ timeout: 5000 }); await page.waitForTimeout(2500) })
  await dump('bot dialog', '[role=dialog], .modal, .dialog', 3000)
  await dump('whole page for the bot dialog', 'body', 4500)
  await shot('walk-06-new-bot.png')
  await step('pick a template', async () => {
    await page.getByRole('button', { name: /Nothing/ }).click({ timeout: 4000 })
    await page.waitForTimeout(600)
    await dump('template menu', 'body', 6000)
    await shot('walk-06b-templates.png')
    await page.getByText('Docs keeper', { exact: true }).click()
    await page.waitForTimeout(800)
    await dump('after choosing Docs keeper', '[role=dialog]', 2500)
    await shot('walk-06c-docs-keeper.png')
  })

  // 4. History: a past conversation to search
  await step('right sidebar with Ctrl+Shift+L', async () => { await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.locator('[role=dialog]').getByRole('button', { name: 'Cancel' }).click({ timeout: 2000 }).catch(() => {}); await page.keyboard.press('Control+Shift+L'); await page.waitForTimeout(800) })
  await step('History tab and a search', async () => {
    await page.getByRole('tab', { name: /History/ }).click({ timeout: 4000 })
    await page.getByPlaceholder('Search conversations').fill('onboarding')
    await page.waitForTimeout(2500)
    await dump('history search, Workbench scope', 'body', 1800)
    await shot('walk-07-history.png')
    await page.getByRole('button', { name: 'All', exact: true }).or(page.getByText('All', { exact: true })).first().click({ timeout: 3000 })
    await page.waitForTimeout(2500)
    await dump('history search, All scope', 'body', 2000)
    await shot('walk-08-history-all.png')
  })
} finally {
  console.log('FAIL walk ends failed on purpose so the pictures come back')
  await app.close()
  process.exit(1)
}
