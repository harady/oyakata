// End-to-end check that the model menu reads an agent's model list again each time it opens: a
// model the agent added to its own list while the page was open shows in the menu without
// reopening the page. Runs hidden, with a test folder in place of the agent's home.
//
//   pnpm build && node e2e/model-list-reread.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const codexHome = join(userData, 'codex-home')
mkdirSync(codexHome, { recursive: true })

const model = (slug, name, priority) => ({ slug, display_name: name, visibility: 'list', priority, supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }], default_reasoning_level: 'medium' })
const writeModels = (...models) => writeFileSync(join(codexHome, 'models_cache.json'), JSON.stringify({ models }))
writeModels(model('test-model-one', 'Test One', 1))

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: {},
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CODEX_HOME: codexHome },
})
const page = await app.firstWindow()
try {
  await page.waitForSelector('.pane')
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, repo)
  await page.getByRole('button', { name: '＋ New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  await draft.getByRole('radio', { name: /Codex/ }).click()

  await draft.locator('.model-chip').click()
  const menu = page.locator('.options-menu').first()
  await menu.locator('.menu-item', { hasText: 'Test One' }).waitFor({ timeout: 30_000 })
  check('the menu lists the models the agent has', (await menu.locator('.menu-item', { hasText: 'Test Two' }).count()) === 0)
  await page.keyboard.press('Escape')

  // The agent adds a model to its list while the page stays open.
  writeModels(model('test-model-two', 'Test Two', 0), model('test-model-one', 'Test One', 1))
  await draft.locator('.model-chip').click()
  await page.locator('.options-menu').first().locator('.menu-item', { hasText: 'Test Two' }).waitFor({ timeout: 15_000 }).catch(() => {})
  check('opening the menu again shows the model it added', (await page.locator('.options-menu').first().locator('.menu-item', { hasText: 'Test Two' }).count()) === 1)
  await page.keyboard.press('Escape')
} finally {
  await app.close()
}
if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
