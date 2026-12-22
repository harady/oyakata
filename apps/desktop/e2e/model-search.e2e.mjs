// End-to-end check that the model menu shows a search box only when the agent has a long list of
// models, and that typing narrows the list by name and ID and Enter picks the first match. Runs
// hidden, with a test folder in place of the agent's home.
//
//   pnpm build && node e2e/model-search.e2e.mjs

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
const many = Array.from({ length: 14 }, (_, i) => model(`alpha-${i + 1}`, `Alpha ${i + 1}`, i + 1))
writeModels(...many, model('zeta-special', 'Zeta Special', 20))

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
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  await draft.getByRole('radio', { name: /Codex/ }).click()

  const open = async () => {
    await draft.locator('.model-chip').click()
    const menu = page.locator('.options-menu').first()
    await menu.locator('.menu-item', { hasText: 'Zeta Special' }).waitFor({ timeout: 30_000 })
    return menu
  }
  let menu = await open()
  const box = menu.locator('.menu-search')
  check('a long list has a search box', (await box.count()) === 1)
  await page.waitForTimeout(200)
  check('the box has the keyboard', await box.evaluate((el) => el === document.activeElement))

  await page.keyboard.type('zeta')
  check('typing narrows the list by name', (await menu.locator('.menu-item', { hasText: 'Alpha' }).count()) === 0 && (await menu.locator('.menu-item', { hasText: 'Zeta Special' }).count()) === 1)
  await box.fill('alpha-1')
  check('typing matches the ID too', (await menu.locator('.menu-item', { hasText: 'Alpha 1' }).count()) >= 1 && (await menu.locator('.menu-item', { hasText: 'Zeta' }).count()) === 0)
  // Many matches scroll inside the menu, like the whole list, and the menu stays in the window.
  await box.fill('a')
  const resultBox = await menu.boundingBox()
  check('the matches scroll inside the menu, which stays in the window', (await menu.locator('[data-found].menu-scroll').count()) === 1 && resultBox.y >= 0 && resultBox.y + resultBox.height <= (await page.evaluate(() => window.innerHeight)), JSON.stringify(resultBox))
  await box.fill('no-such-model')
  check('no match says so', (await menu.locator('.menu-item', { hasText: /Alpha|Zeta/ }).count()) === 0 && (await menu.getByText('No models match.').count()) === 1)
  await box.fill('zeta')
  await page.keyboard.press('ArrowDown')
  // Not to a row above the matches (the update row, when there is one): the focus lands inside them.
  check('the down arrow moves to the first match', await page.evaluate(() => document.activeElement?.closest('[data-found]') !== null && document.activeElement?.textContent?.includes('Zeta Special') === true))
  // With the box empty, Down goes to the first row after it, not to one above the box.
  await box.fill('')
  await box.focus()
  await page.keyboard.press('ArrowDown')
  check('the down arrow with an empty box goes to the first row after it', await page.evaluate(() => {
    const field = document.querySelector('.menu-search')
    const at = document.activeElement
    return !!field && !!at && at !== field && at.classList.contains('menu-item') && !!(field.compareDocumentPosition(at) & Node.DOCUMENT_POSITION_FOLLOWING)
  }))
  await page.keyboard.press('Escape')
  menu = await open()
  await menu.locator('.menu-search').fill('zeta')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  check('Enter picks the first match', (await draft.locator('.model-chip').innerText()).includes('Zeta Special'), await draft.locator('.model-chip').innerText())

  // Opened for the effort list (what Ctrl+Shift+E asks for): the keyboard goes there, not to the box.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('oyakata:open-chip', { detail: { sessionId: document.querySelector('.new-page')?.getAttribute('data-session-id'), which: 'effort' } })))
  await page.locator('.options-menu.submenu[aria-label="Effort"]').waitFor({ timeout: 5_000 }).catch(() => {})
  await page.waitForTimeout(300)
  check('asking for the effort list opens with the keyboard in the effort list', await page.evaluate(() => !!document.activeElement?.closest('.options-menu[aria-label="Effort"]')))
  await page.keyboard.press('Escape')

  // A short list has no box.
  writeModels(model('alpha-1', 'Alpha 1', 1), model('alpha-2', 'Alpha 2', 2))
  await draft.locator('.model-chip').click()
  const shortMenu = page.locator('.options-menu').first()
  await shortMenu.locator('.menu-item', { hasText: 'Zeta Special' }).waitFor({ state: 'detached', timeout: 30_000 })
  check('a short list has no search box', (await shortMenu.locator('.menu-search').count()) === 0)
  await page.keyboard.press('Escape')
} finally {
  await app.close()
}
if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
