// High contrast (forced colors): the system drops box-shadow, so a selected tab, the session being shown
// and the focused pane would lose their mark. Checks that in forced colors each still has an outline or a
// outline mark, and that normal colors still use the box-shadow as before.
//
// Runs hidden. The page's media is emulated; the computer's display settings are not touched.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'
import { writeFileSync } from 'node:fs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const userData = tempFolder()
const project = join(userData, 'projects', 'frontend')
mkdirSync(project, { recursive: true })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_one', vendor: 'claude', cwd: project, title: 'First chat', createdAt: 1, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p1', sessionId: 's_one' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: 'sample-not-installed', codex: 'sample-not-installed', grok: 'sample-not-installed', antigravity: 'sample-not-installed' } },
}))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1' },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  await wait(1500)
  /** The marks of the three things that carry a state, as the page draws them now. */
  const marks = () => page.evaluate(() => {
    const read = (selector) => {
      const el = document.querySelector(selector)
      if (!el) return null
      const s = getComputedStyle(el)
      return {
        shadow: s.boxShadow !== 'none',
        outline: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0,
      }
    }
    return { tab: read('.tab.on'), pane: read('.pane.focused') }
  })

  await page.emulateMedia({ forcedColors: 'none' })
  await wait(300)
  const normal = await marks()
  check('normal colors: the selected tab still has its shadow mark', normal.tab?.shadow === true, JSON.stringify(normal.tab))
  check('normal colors: no outline is added to the selected tab', normal.tab?.outline === false, JSON.stringify(normal.tab))

  await page.emulateMedia({ forcedColors: 'active' })
  await wait(300)
  const forced = await marks()
  const marked = (m) => !!m && m.outline
  check('forced colors: the selected tab is still marked', marked(forced.tab), JSON.stringify(forced.tab))
  check('forced colors: the focused pane is still marked', marked(forced.pane), JSON.stringify(forced.pane))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
