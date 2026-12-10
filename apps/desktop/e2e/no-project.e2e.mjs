// End-to-end check of starting a session with no project: "No project" in the New session page's
// folder list gives the session a folder of its own (outside the app's data), the sidebar groups
// such sessions under "No project", and the folder is not offered again among the folders to pick.
// Drives a build of the app with Playwright, hidden like layout.e2e.mjs. No real agent is started:
// the command is a small stand-in that stays running.
//
//   pnpm build && node e2e/no-project.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
// The folder the app makes goes under here, not under the real home folder.
const scratchRoot = join(userData, 'Oyakata', 'scratch')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const standIn = join(userData, 'stand-in.mjs')
writeFileSync(standIn, `if (process.argv.includes('--version')) console.log('stand-in 1.2.3')\nelse process.stdin.resume()\n`)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node "${standIn}"` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}

const env = { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_SCRATCH_ROOT: scratchRoot }
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env })
const shot = async (name) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.invalidate()
    await new Promise((resolve) => setTimeout(resolve, 250))
    return (await contents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(png, 'base64'))
}
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane', { timeout: 40000 })
  await page.getByRole('button', { name: '＋ New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  check('nothing is made until it is asked for', !existsSync(scratchRoot))
  await draft.getByRole('radio', { name: /^Claude/ }).click()
  await shot('no-project-1-new-session.png')
  await draft.getByRole('button', { name: /^No project/ }).click()
  check('a folder of its own is made outside the app’s data', await until(() => existsSync(scratchRoot)))
  check('and checked as the folder to start in', await until(async () => (await draft.locator('[aria-label="Folder"] [aria-checked="true"] .pi-label').innerText()) === 'No project'))
  await draft.getByRole('button', { name: /Start in the terminal/ }).click()
  await page.waitForSelector('.pane-foot .model-chip', { timeout: 30000 })
  const heading = page.locator('.sidebar .project-name')
  check('the sidebar lists the session under "No project"', await until(async () => (await heading.allInnerTexts()).includes('No project')), (await heading.allInnerTexts()).join(','))
  await shot('no-project-2-sidebar.png')

  await page.getByRole('button', { name: '＋ New session', exact: true }).click()
  const again = page.locator('.new-page')
  await again.waitFor()
  const radios = await again.locator('[aria-label="Folder"] [role=radio]').allInnerTexts()
  check('its folder is not offered among the folders to pick', radios.every((t) => !t.includes('scratch')) && radios.filter((t) => t.includes('No project')).length === 1, radios.join(' | '))
  check('"No project" itself is still offered', (await again.getByRole('button', { name: /^No project/ }).count()) === 1)
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
