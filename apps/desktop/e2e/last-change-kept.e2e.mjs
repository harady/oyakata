// What the person changed just before the page goes (loaded again, or its window closed) is kept: the
// page sends its changes to the app a moment later, and the last one must not go with it.
//
// Runs hidden like layout.e2e.mjs. No agent is started: the command of the sessions only waits.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const waits = join(userData, 'waits.mjs')
writeFileSync(waits, 'setInterval(() => {}, 1000)\n')

const names = ['One', 'Two', 'Three']
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: names.map((title, i) => ({ id: `s_${i}`, vendor: 'claude', cwd: userData, title, createdAt: i + 1 })),
  workbenches: names.map((name, i) => ({ id: `wb_${i}`, name: `Bench ${name}`, layout: { kind: 'pane', id: `p_${i}`, sessionId: `s_${i}` } })),
  activeWorkbenchId: 'wb_0',
  settings: { commands: { claude: `node "${waits}"` } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const start = async () => {
  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1' },
  })
  const page = await app.firstWindow()
  await page.locator('.sidebar .session .s-title').first().waitFor({ timeout: 60_000 })
  return { app, page }
}
/** The session shown, once the page has settled on one. */
const shown = async (page, wanted) => {
  const tab = page.locator('.pane [role="tab"][aria-selected="true"] .tab-title').first()
  await tab.waitFor({ timeout: 30_000 })
  for (let i = 0; i < 50 && (await tab.innerText()).trim() !== wanted; i++) await page.waitForTimeout(100)
  return (await tab.innerText()).trim()
}
/**
 * Shows a session, and loads the page again before the change is sent: the page's short waits are made
 * long first, as the load could else come after them.
 */
const showAndReload = async (page, title) => {
  const chosen = await page.evaluate(async (name) => {
    const wait = window.setTimeout
    window.setTimeout = (run, ms, ...args) => wait(run, ms === 50 ? 60_000 : ms, ...args)
    const row = [...document.querySelectorAll('.sidebar .session .s-title')].find((e) => e.textContent.trim() === name)
    row.click()
    await new Promise((done) => wait(done, 300))
    return document.querySelector('.pane [role="tab"][aria-selected="true"] .tab-title')?.textContent.trim()
  }, title)
  check('another is chosen, and shown', chosen === title, chosen)
  await page.reload()
}

let { app, page } = await start()
try {
  check('the first workbench is shown', (await shown(page, 'One')) === 'One')
  await showAndReload(page, 'Two')
  await page.locator('.sidebar .session .s-title').first().waitFor({ timeout: 60_000 })
  const after = await shown(page, 'Two')
  check('loaded again right after another was chosen, the page shows that one', after === 'Two', after)
} finally {
  await closeApp(app)
}
;({ app, page } = await start())
try {
  const after = await shown(page, 'Two')
  check('so does the app started again', after === 'Two', after)
} finally {
  await closeApp(app)
}

console.log(failed ? `${failed} failed` : 'last-change-kept: ok')
process.exit(failed ? 1 : 0)
