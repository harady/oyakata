// End-to-end check of the folders the New session page offers where this app's own history has
// few: the folders the agents' recent conversations began in (read from their own files, only
// where the folder is still there and not a temporary one), after the app's own, up to eight. The
// conversations are test files in test folders (never this computer's), and the app is given a
// temporary folder of its own, so the other test folders count as lasting ones. Drives a build of
// the app with Playwright.
//
//   pnpm build && node e2e/recent-folders.e2e.mjs
//
// Runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const root = tempFolder('recent-folders-')
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

const claudeHome = join(root, 'claude-home')
const codexHome = join(root, 'codex-home')
mkdirSync(codexHome, { recursive: true })
const at = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000).toISOString()
const claudeFile = (n, cwd, minutesAgo) => {
  const id = `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`
  const dir = join(claudeHome, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const line = { type: 'user', uuid: `u${n}`, sessionId: id, cwd, gitBranch: 'main', timestamp: at(minutesAgo), message: { role: 'user', content: `Work in ${cwd}` } }
  const file = join(dir, `${id}.jsonl`)
  writeFileSync(file, JSON.stringify(line) + '\n')
  // The list orders by when a file last changed.
  utimesSync(file, new Date(at(minutesAgo)), new Date(at(minutesAgo)))
}
// Ten folders (the newest first), one of them gone, one temporary, and one folder twice.
const folders = Array.from({ length: 10 }, (_, i) => join(root, `project-${i}`))
for (const f of folders) mkdirSync(f)
const gone = join(root, 'removed-since')
claudeFile(0, gone, 1)
const temp = join(root, 'temp')
const scratch = join(temp, 'scratch-of-another-tool')
mkdirSync(scratch, { recursive: true })
claudeFile(30, scratch, 2)
folders.forEach((f, i) => claudeFile(i + 1, f, 10 + i))
claudeFile(20, folders[0], 500)

const userData = join(root, 'data')
mkdirSync(userData)
const work = folders[9]
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_one', vendor: 'shell', cwd: work, title: 'One', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_one' } }],
    activeWorkbenchId: 'wb',
  }),
)
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeHome, CODEX_HOME: codexHome, TEMP: temp, TMP: temp, TMPDIR: temp },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  const listed = await page.evaluate(() => window.oyakata.recentAgentFolders())
  check('the folders the agents worked in, newest first, each once', JSON.stringify(listed) === JSON.stringify(folders.slice(0, 8)), JSON.stringify(listed))
  check('one that is gone is left out', !listed.includes(gone))
  check('and one in the temporary folder', !listed.includes(scratch))
  await page.getByRole('button', { name: '＋ New session', exact: true }).click()
  const picks = page.locator('.new-page').getByRole('radiogroup', { name: 'Folder' })
  const listedFolders = picks.locator('[role=radio][title]')
  const shown = async () => (await listedFolders.allInnerTexts()).map((t) => t.trim())
  const ok = await listedFolders.nth(5).waitFor({ timeout: 15000 }).then(() => true, () => false)
  const names = await shown()
  check('the page lists them after the app\'s own folder, up to eight', ok && names.length === 8 && names[0].includes('project-9'), names.join(' | '))
  check('with none twice', new Set(names.map((n) => n.toLowerCase())).size === names.length)
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
