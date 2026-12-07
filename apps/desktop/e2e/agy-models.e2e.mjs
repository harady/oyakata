// End-to-end check that a model Antigravity adds shows without starting the app again: its list is
// what `agy models` answered, so once that answer is old, opening the model menu asks again.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/agy-models.e2e.mjs
//
// Runs hidden like layout.e2e.mjs, with a stand-in set as Antigravity's command.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { advanceMainTime } from './testClock.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const listFile = join(userData, 'models.txt')
const asked = join(userData, 'asked.txt')
const offer = (...models) => writeFileSync(listFile, models.map((name) => `sample-${name.toLowerCase()}-high\tSample ${name} (High)\n`).join(''))
offer('Flash')
const timesAsked = () => (existsSync(asked) ? readFileSync(asked, 'utf8').length : 0)

const fake = join(userData, 'fake-agy.mjs')
writeFileSync(
  fake,
  `import { appendFileSync, readFileSync } from 'node:fs'
if (process.argv[2] === 'models') {
  appendFileSync(${JSON.stringify(asked)}, '.')
  process.stdout.write('Fetching available models...\\n' + readFileSync(${JSON.stringify(listFile)}, 'utf8'))
} else {
  process.stdin.resume()
}
`,
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_agy', vendor: 'antigravity', cwd: userData, title: 'Agy', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_agy' } }],
    activeWorkbenchId: 'wb',
    settings: { commands: { antigravity: `node "${fake}"` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow()
  const chip = page.locator('.pane-foot .model-chip')
  const menu = page.locator('.options-menu').first()
  const model = (name) => menu.locator('.menu-item', { hasText: `Sample ${name}` })
  const shows = (name, timeout = 30_000) => model(name).waitFor({ timeout }).then(() => true, () => false)

  await chip.click()
  check('the menu offers what Antigravity listed', await shows('Flash'))
  await page.keyboard.press('Escape')

  offer('Flash', 'Pro')
  const before = timesAsked()
  await chip.click()
  await shows('Flash')
  await page.waitForTimeout(3_000)
  check('a recent answer is used as it is: nothing is run', timesAsked() === before && (await model('Pro').count()) === 0, `asked ${timesAsked()} times, ${before} before`)
  await page.keyboard.press('Escape')

  await advanceMainTime(app, 31 * 60_000)
  await chip.click()
  check('an old one is asked for again, and the open menu shows the new model', await shows('Pro'))
  check('asked once', timesAsked() === before + 1, `asked ${timesAsked()} times, ${before} before`)
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
