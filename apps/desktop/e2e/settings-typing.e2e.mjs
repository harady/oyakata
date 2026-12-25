// Enter belongs to the input method until the text is committed.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { command } from './commandKey.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const data = tempFolder('settings-typing-')
const missing = 'sample-not-installed'
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Workspace', layout: { kind: 'pane', id: 'pane', sessionId: null } }],
  sessions: [],
  settings: { commands: { claude: missing, codex: missing, grok: missing, antigravity: missing } },
}))

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
    CLAUDE_CONFIG_DIR: join(data, 'claude'), CODEX_HOME: join(data, 'codex'), DO_NOT_TRACK: '1' },
})
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  await page.locator('.sidebar').waitFor()
  await page.keyboard.press(command('Control+,'))
  const modal = page.locator('.modal.settings')
  await modal.waitFor()
  const group = (name) => modal.locator('.settings-nav').getByRole('button', { name, exact: true })
  const enter = (field, composing) => field.evaluate((input, composing) => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true,
      isComposing: composing, keyCode: composing ? 13 : 229 }))
  }, composing)
  const focused = (field) => field.evaluate((input) => input === document.activeElement)
  const search = modal.locator('.settings-search')
  await search.fill('Branch prefix')
  await enter(search, true)
  assert.equal(await focused(search), true)
  await search.press('Enter')
  const prefix = modal.locator('#branch-prefix')
  await prefix.waitFor()
  await prefix.fill('topic/')
  await enter(prefix, false)
  assert.equal(await focused(prefix), true, 'a conversion key did not finish editing the prefix')
  await prefix.press('Enter')
  assert.equal(await focused(prefix), false)
  await group('Agents').press('Enter')
  await modal.locator('.other-agents > summary').press('Enter')
  const name = modal.locator('.agent-add input[aria-label="Name"]')
  const line = modal.locator('.agent-add input[aria-label="Command"]')
  await name.fill('Example')
  const draft = missing + ' --folder \u4ed5\u4e8b'
  await line.fill(draft)
  await enter(line, true)
  assert.equal(await line.inputValue(), draft, 'choosing a conversion did not add an agent')
  await enter(line, false)
  assert.equal(await name.inputValue(), 'Example')
  await line.press('Enter')
  await page.waitForFunction(() => document.querySelector('.agent-add input[aria-label="Command"]')?.value === '')
  await page.keyboard.press('Escape')
  await modal.waitFor({ state: 'detached' })
  console.log('PASS settings wait for composition to finish before saving')
} finally {
  await closeApp(app)
}
