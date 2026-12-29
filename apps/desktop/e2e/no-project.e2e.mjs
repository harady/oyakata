// End-to-end check of starting a session with no project: "No project" in the New session page's
// folder list gives the session a folder of its own (outside the app's data), the sidebar groups
// such sessions under "No project", and the folder is not offered again among the folders to pick.
// A page left with a task typed keeps its folder when the app is started again.
// Drives a build of the app with Playwright, hidden like layout.e2e.mjs. No real agent is started:
// the command is a small stand-in that stays running.
//
//   pnpm build && node e2e/no-project.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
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
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir], env })
let app = await launch()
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
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  check('nothing is made until it is asked for', !existsSync(scratchRoot))
  await draft.getByRole('radio', { name: /^Claude/ }).click()
  await shot('no-project-1-new-session.png')
  const noProject = draft.getByRole('radio', { name: /^No project/ })
  await noProject.dblclick()
  check('a folder of its own is made outside the app’s data', await until(() => existsSync(scratchRoot)))
  check('and checked as the folder to start in', await until(async () => (await draft.locator('[aria-label="Folder"] [aria-checked="true"] .pi-label').innerText()) === 'No project'))
  check('the same row keeps its description and shows a check', await draft.getByText('No project', { exact: true }).count() === 1 &&
    await noProject.getByText('A folder of its own, for a short talk').isVisible() && await noProject.locator('.pi-check').isVisible())
  await noProject.click()
  await shot('no-project-selected.png')
  check('clicking again creates no extra folder', readdirSync(scratchRoot).length === 1)
  await draft.getByRole('button', { name: /Start in the terminal/ }).click()
  await page.waitForSelector('.pane-foot .model-chip', { timeout: 30000 })
  const heading = page.locator('.sidebar .project-name')
  check('the sidebar lists the session under "No project"', await until(async () => (await heading.allInnerTexts()).includes('No project')), (await heading.allInnerTexts()).join(','))
  const titles = page.locator('.sidebar .session .s-title')
  check('the empty session shows the agent name', await until(async () => (await titles.allTextContents()).includes('Claude')))
  await shot('no-project-2-sidebar.png')

  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const again = page.locator('.new-page')
  await again.waitFor()
  const folders = await again.locator('[aria-label="Folder"] [role=radio][title]').allInnerTexts()
  check('its folder is not offered among the folders to pick', folders.every((t) => !t.includes('scratch')), folders.join(' | '))
  check('a new draft starts with its own unchecked choice', await noProject.count() === 1 && !await noProject.isChecked())
  await again.getByRole('radio', { name: /^Claude/ }).click()
  await noProject.click()
  await again.getByRole('button', { name: /Start in the terminal/ }).click()
  check('a second empty session gets a distinct name and folder', await until(async () => {
    const names = await titles.allTextContents()
    return names.includes('Claude') && names.includes('Claude 2') && readdirSync(scratchRoot).length === 2
  }))

  await page.getByRole('button', { name: 'New session', exact: true }).click()
  await again.waitFor()
  await noProject.click()
  check('a third page gets a folder too', await until(async () => (await noProject.isChecked()) && readdirSync(scratchRoot).length === 3))
  await again.getByRole('textbox').first().fill('a short talk')
  await page.waitForTimeout(1000)
  await app.close()
  app = await launch()
  const restarted = (await app.firstWindow()).locator('.new-page')
  await restarted.waitFor({ timeout: 40000 })
  await restarted.page().waitForTimeout(1500)
  check('started again, the page still has its task and its own folder', (await restarted.getByRole('textbox').first().inputValue()) === 'a short talk' &&
    (await restarted.getByRole('radio', { name: /^No project/ }).isChecked()) && readdirSync(scratchRoot).length === 3)

  // Enter pressed while No project's folder is still being made: the session starts once it is there, with the text typed.
  const later = restarted.page()
  await later.locator('.pane').getByRole('button', { name: 'Cancel', exact: true }).click()
  await restarted.waitFor({ state: 'detached' })
  await later.getByRole('button', { name: 'New session', exact: true }).click()
  await later.locator('.new-page').getByRole('radio', { name: /^Claude/ }).click()
  const typed = 'typed while its folder is made'
  // In one go, as fast as no one types: the folder cannot be there yet when Enter comes.
  const early = await later.evaluate(([text, mac]) => {
    const page = [...document.querySelectorAll('.new-page')].find((p) => p.offsetParent)
    ;[...page.querySelectorAll('[role=radio]')].find((b) => b.textContent.startsWith('No project')).click()
    const box = page.querySelector('textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, text)
    box.dispatchEvent(new Event('input', { bubbles: true }))
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: !mac, metaKey: mac, bubbles: true, cancelable: true }))
    return !page.querySelector('[aria-label="Folder"] [aria-checked="true"]')
  }, [typed, process.platform === 'darwin'])
  const laterTitles = later.locator('.sidebar .session .s-title')
  check('Enter pressed while its folder is made starts the session once it is there', early && await until(async () => (await laterTitles.allTextContents()).some((t) => t.startsWith('typed while'))),
    `${early} ${(await laterTitles.allTextContents()).join(' | ')}`)
  check('with the text typed, in a folder of its own', readdirSync(scratchRoot).length === 4 && (await later.locator('.new-page:visible').count()) === 0)
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
