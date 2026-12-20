// Exercise the first two conversations on a machine with only one agent.
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { tempFolder } from './testData.mjs'

const appDir = resolve(import.meta.dirname, '..')
const shots = join(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })
const agent = join(import.meta.dirname, 'sample-chat.mjs')
const names = ['claude', 'codex', 'grok', 'antigravity']
const commands = Object.fromEntries(names.map(name => [name, name + '.exe "' + agent + '"']))

async function visit(only, language) {
  const root = tempFolder()
  const bin = join(root, 'bin')
  mkdirSync(bin)
  if (only !== 'none') copyFileSync(process.execPath, join(bin, only + '.exe'))
  const path = [bin, join(process.env.SystemRoot, 'System32'), join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0'), process.env.SystemRoot].join(';')
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'path'))
  const app = await electron.launch({ executablePath: createRequire(import.meta.url)('electron'), args: [appDir], env: {
    ...env, PATH: path, OYAKATA_USER_DATA: root, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, DO_NOT_TRACK: '1',
    OYAKATA_SAMPLE_COMMANDS: JSON.stringify(commands), OYAKATA_SCRATCH_ROOT: join(root, 'Oyakata', 'scratch'),
    CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'codex'), GROK_HOME: join(root, 'grok'),
  } })
  const label = only + '-' + language
  const page = await app.firstWindow()
  page.setDefaultTimeout(14000)
  const snap = async step => {
    await page.waitForTimeout(500)
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents
      wc.invalidate()
      await new Promise(resolve => setTimeout(resolve, 160))
      return (await wc.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shots, label + '-' + step + '.png'), Buffer.from(png, 'base64'))
    const chosen = await page.locator('.new-page .agent[aria-checked=true]').first().getAttribute('data-vendor', { timeout: 150 }).catch(() => '')
    console.log('Sample', label, step, chosen, (await page.locator('footer.usage-bar').allTextContents()).join(' '))
  }
  const ja = language === 'ja'
  try {
    const form = page.locator('.new-page')
    await form.waitFor()
    await form.locator('.agent.missing[data-vendor=claude]').waitFor()
    await page.waitForTimeout(2500)
    await snap('first')
    const selected = () => form.locator('.agent[aria-checked=true]').getAttribute('data-vendor')
    assert.equal(await selected(), only === 'none' ? 'claude' : only)
    if (only !== 'codex') return
    for (const step of ['one', 'two']) {
      if (step === 'two') {
        await page.locator('.sidebar').getByRole('button', { name: ja ? /新しいセッション/ : /New session/ }).first().click()
        await form.waitFor()
        await page.waitForTimeout(1000)
        await snap('second')
      }
      assert.equal(await selected(), 'codex')
      await page.locator('footer .usage-vendor[data-vendor=codex] .usage-win').first().waitFor()
      assert.equal(await page.locator('footer .usage-vendor').count(), 1)
      await form.locator('.pick-item.more[role=radio]').click()
      await form.locator('textarea').first().fill('Hello ' + step)
      await form.locator('.primary.start').click()
      await page.getByText('Reply ' + step, { exact: true }).first().waitFor()
      await snap(step)
    }
    await page.getByRole('button', { name: ja ? '新しいワークベンチ' : 'New workbench', exact: true }).click()
    await page.locator('.workbench-list .wb-name').nth(1).waitFor()
    await snap('board')
    await page.locator('.sidebar .sessions .session', { hasText: 'Hello one' }).first().click()
    await page.getByText('Reply one', { exact: true }).first().waitFor()
    await snap('added')
    await page.locator('.workbench-list .wb-name').first().click()
    await page.getByText('Reply two', { exact: true }).first().waitFor()
    await page.locator('.sidebar').getByRole('button', { name: ja ? '設定' : 'Settings', exact: true }).click()
    await page.locator('.settings-nav').waitFor()
    await snap('general')
    await page.locator('.settings-nav').getByText(ja ? '新しいセッション' : 'New sessions', { exact: true }).click()
    await snap('defaults')
    assert.equal(await page.locator('#default-agent').inputValue(), 'codex')
    for (const item of await page.locator('.settings-nav button').all()) {
      await item.click()
      const compact = page.locator('[data-setting="compact-idle-claude"]')
      if (await compact.count()) {
        await compact.scrollIntoViewIfNeeded()
        await snap('agents')
      }
      const rows = (await page.locator('.settings-page').innerText()).split('\n').filter(row => /Claude/.test(row))
      console.log('Settings', label, await item.innerText(), rows.join(' ').slice(0, 180))
    }
  } catch (error) {
    await snap('stopped')
    console.log('Stopped', label, error.message.slice(0, 380))
    process.exitCode = 1
  } finally {
    await app.close()
  }
}

for (const only of ['grok', 'none', 'codex']) for (const language of ['en', 'ja']) await visit(only, language)
