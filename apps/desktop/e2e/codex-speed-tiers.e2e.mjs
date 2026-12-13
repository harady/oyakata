// End-to-end check that Codex's model menu offers the speed tiers of the model chosen, as the Codex
// CLI lists them (`debug models`, `service_tiers`): a Speed group for a model that has tiers, none
// for one that has not, the chosen tier named on the chip, and dropped when a model without it is
// picked. A stand-in command answers `debug models`. Runs hidden.
//
//   pnpm build && node e2e/codex-speed-tiers.e2e.mjs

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

const model = (slug, name, priority, tiers) => ({
  slug, display_name: name, visibility: 'list', priority,
  supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }], default_reasoning_level: 'medium',
  service_tiers: tiers,
})
const fastTier = [{ id: 'priority', name: 'Fast', description: '2x speed, increased usage' }]
const stand = join(userData, 'codex-stand-in.mjs')
writeFileSync(stand, `
const args = process.argv.slice(2).join(' ')
if (args === 'debug models') {
  console.log(JSON.stringify({ models: [${JSON.stringify(model('quick-model', 'Quick Model', 0, fastTier))}, ${JSON.stringify(model('plain-model', 'Plain Model', 1, []))}] }))
} else console.log('stand-in 1.2.3')
`)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { codex: `node "${stand}"` } },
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
  const open = async () => {
    await draft.locator('.model-chip').click()
    const menu = page.locator('.options-menu').first()
    await menu.locator('.menu-item', { hasText: 'Quick Model' }).waitFor({ timeout: 30_000 })
    return menu
  }
  let menu = await open()
  await menu.locator('.menu-item', { hasText: 'Quick Model' }).click()
  menu = await open()
  check('a model with a tier shows a Speed group with it', (await menu.getByRole('group', { name: 'Speed' }).locator('.menu-item', { hasText: 'Fast' }).count()) === 1)
  await menu.getByRole('group', { name: 'Speed' }).locator('.menu-item', { hasText: 'Fast' }).click()
  check('the chip names the chosen tier', /Quick Model.*Fast/.test((await draft.locator('.model-chip').innerText()).replace(/\s+/g, ' ')))
  menu = await open()
  await menu.locator('.menu-item', { hasText: 'Plain Model' }).click()
  check('a model without tiers drops the chosen one from the chip', !/Fast/.test(await draft.locator('.model-chip').innerText()))
  menu = await open()
  check('and shows no Speed group', (await menu.getByRole('group', { name: 'Speed' }).count()) === 0)
  await page.keyboard.press('Escape')
} finally {
  await app.close()
}
if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
