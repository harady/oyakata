// A walk through the docs' steps for a bot woken on a schedule (temporary): make a bot from a
// template, give it a task on a schedule, and look at what the screens say. Ends failed on purpose.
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
const web = join(userData, 'shop', 'web')
mkdirSync(web, { recursive: true })
writeFileSync(join(web, 'README.md'), '# web\n')
const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: web, windowsHide: true })
git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-q', '-m', 'first')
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
    wc.invalidate(); await new Promise((r) => setTimeout(r, 500))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
const dump = async (label, selector = 'body', max = 3000) => {
  const text = await page.locator(selector).first().innerText({ timeout: 5000 }).catch((e) => 'NO TEXT: ' + e.message.split('\n')[0])
  console.log(`--- ${label}\n${text.replace(/\n{2,}/g, '\n').split('\n').join(' | ').slice(0, max)}`)
}
const step = async (name, fn) => { try { await fn(); console.log('OK   ' + name) } catch (e) { console.log('MISS ' + name + ' :: ' + e.message.split('\n')[0]) } }
try {
  await page.locator('.sidebar').waitFor({ timeout: 30000 })
  await step('New bot from the Docs keeper template', async () => {
    await page.getByText('New bot').first().click()
    await page.getByRole('button', { name: /No template/ }).click()
    await page.getByText('Docs keeper', { exact: true }).click()
    await page.getByRole('button', { name: 'Create' }).click()
    await page.waitForTimeout(2500)
  })
  await dump('after creating the bot')
  await shot('bot-01-created.png')
  await step('Scheduled', async () => { await page.getByText('Scheduled', { exact: true }).first().click(); await page.waitForTimeout(1200) })
  await dump('Scheduled page')
  await shot('bot-02-scheduled.png')
  await step('new task button', async () => {
    const b = page.getByRole('button', { name: /New (scheduled )?task|Add (a )?task|New schedule/ }).first()
    console.log('buttons:', (await page.getByRole('button').allInnerTexts()).join(' | ').slice(0, 600))
    await b.click({ timeout: 3000 })
    await page.waitForTimeout(800)
  })
  await dump('new task form')
  await shot('bot-03-new-task.png')
  await step('choose the bot instead of an agent', async () => {
    const agent = page.getByLabel(/^Agent/).first()
    console.log('agent options:', (await agent.locator('option').allInnerTexts().catch(() => [])).join(' | '))
    await shot('bot-04-agent-choice.png')
  })
} finally {
  console.log('FAIL walk ends failed on purpose so the log and pictures come back')
  await app.close()
  process.exit(1)
}
