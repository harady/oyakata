// End-to-end check that Codex's model menu lists what the Codex CLI the person set up says
// (`debug models`), not the models_cache.json that every Codex on the computer shares and an older
// one writes its own list back over. A stand-in command answers `debug models`; the file holds a
// shorter list, as an older Codex leaves it. The CLI is slow to list its models, and what a check says of
// sign-in does not wait for that. Runs hidden.
//
//   pnpm build && node e2e/codex-models-from-cli.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const codexHome = join(userData, 'codex-home')
mkdirSync(codexHome, { recursive: true })

const model = (slug, name, priority, efforts = ['low', 'medium']) => ({ slug, display_name: name, visibility: 'list', priority, supported_reasoning_levels: efforts.map((effort) => ({ effort })), default_reasoning_level: 'medium' })
// What an older Codex left in the shared file.
writeFileSync(join(codexHome, 'models_cache.json'), JSON.stringify({ models: [model('older-model', 'Older Model', 1)] }))
// The CLI the person set up: knows a newer model, and counts how often it was asked.
const calls = join(userData, 'calls.txt')
const stand = join(userData, 'codex-stand-in.mjs')
writeFileSync(stand, `
import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2).join(' ')
if (args === 'debug models') {
  appendFileSync(${JSON.stringify(calls)}, 'models\\n')
  await new Promise((r) => setTimeout(r, 4000))
  console.log(JSON.stringify({ models: [${JSON.stringify(model('newer-model', 'Newer Model', 0, ['low', 'medium', 'persistent']))},${JSON.stringify(model('older-model', 'Older Model', 1))}] }))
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
  // The CLI takes four seconds to list its models: the check answers before that, with the file's list and
  // a word that the CLI's is coming (so a menu asks again), and a row of a list does not ask for the list at all.
  {
    const command = `node "${stand}"`
    const asked = Date.now()
    const first = await page.evaluate((c) => window.oyakata.checkAgent('codex', c, true), command)
    const took = Date.now() - asked
    check('what a check says of sign-in does not wait for the CLI\'s model list', took < 3000 && first.renewing === true && first.models.some((m) => m.id === 'older-model'), `${took} ms, renewing ${first.renewing}`)
    const row = await page.evaluate((c) => window.oyakata.checkAgent('codex', c, false, undefined, true), command)
    check('and a row of a list is answered with no list asked for', row.renewing !== true)
  }
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, repo)
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  await draft.getByRole('radio', { name: /Codex/ }).click()
  await draft.locator('.model-chip').click()
  const menu = page.locator('.options-menu').first()
  await menu.locator('.menu-item', { hasText: 'Newer Model' }).waitFor({ timeout: 30_000 }).catch(() => {})
  check('the menu lists the model the CLI knows, not only the shared file\'s', (await menu.locator('.menu-item', { hasText: 'Newer Model' }).count()) === 1)
  // The model it starts with offers the persistent level, which says before it is picked that it runs for hours.
  await menu.getByRole('menuitem', { name: /Effort/ }).hover()
  const efforts = page.locator('.options-menu.submenu')
  await efforts.waitFor()
  const persistent = efforts.getByRole('menuitemradio', { name: /persistent/ })
  check(
    'its persistent level is marked and says it runs for hours and uses a lot',
    (await persistent.locator('.mi-label').innerText()) === '∞ persistent' &&
      (await persistent.locator('.mi-detail').innerText()) === 'Keeps working for hours. Uses a lot of your usage.',
    await persistent.innerText().catch(() => ''),
  )
  check('and the other levels carry no such line', (await efforts.getByRole('menuitemradio', { name: 'low' }).locator('.mi-detail').count()) === 0)
  // Escape closes the submenu first, then the menu.
  for (let i = 0; i < 3 && (await page.locator('.options-menu').count()) > 0; i++) await page.keyboard.press('Escape')
  // Opening the menu again within the quarter hour does not ask the CLI again. The window may have asked by itself
  // before the check above had it asked anew, so the times until here are not told: only that no more come.
  const timesAsked = () => readFileSync(calls, 'utf8').trim().split('\n').length
  const before = timesAsked()
  await draft.locator('.model-chip').click()
  await page.locator('.options-menu').first().locator('.menu-item', { hasText: 'Older Model' }).waitFor({ timeout: 15_000 })
  await page.keyboard.press('Escape')
  // Long enough for the CLI to have started, if it is to be asked.
  await page.waitForTimeout(1500)
  check('and the CLI is not asked for the list each time a menu opens', timesAsked() === before, `asked ${before} times, then ${timesAsked()}`)
} finally {
  await app.close()
}
if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
