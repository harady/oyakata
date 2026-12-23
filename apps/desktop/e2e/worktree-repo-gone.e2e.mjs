// End-to-end check of removing a session whose worktree's repository was deleted or moved away: the
// session goes, what is left of the worktree stays, and the removal can be undone. Hidden, like
// layout.e2e.mjs.
//
//   pnpm build && pnpm e2e worktree-repo-gone

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { questionsOf } from './dialogs.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const work = join(userData, 'work')
const root = join(userData, 'app') // never made: the repository is gone
// One made in the repository's own folder went with it; one made beside it, with those of other repositories, stayed.
const gone = join(root, '.claude', 'worktrees', 'gone')
const left = join(userData, 'topic', 'app')
for (const folder of [work, left]) mkdirSync(folder, { recursive: true })
writeFileSync(join(left, 'notes.txt'), 'kept')
writeFileSync(join(userData, 'worktrees-made.json'), JSON.stringify([{ root, path: left, branch: 'topic' }]))
const inTree = (id, title, path, branch) => ({ id, vendor: 'shell', cwd: path, title, createdAt: Date.now(), worktree: { root, path, branch } })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_a', vendor: 'shell', cwd: work, title: 'Alpha', createdAt: Date.now() }, inTree('s_g', 'Gone', gone, 'worktree-gone'), inTree('s_l', 'Left', left, 'topic')],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_a' } }],
  activeWorkbenchId: 'wb_main',
  settings: {},
}))
const titles = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.map((s) => s.title).join()

let failed = 0
const check = (name, ok, detail = '') => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ` (${detail})` : ''))
  if (!ok) failed++
}
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await Promise.resolve().then(fn).catch(() => false)) return true
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_USER_DATA: userData },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar', { timeout: 40000 })
  const questions = questionsOf(page)
  const remove = async (title) => {
    await page.locator('.sidebar .session', { hasText: title }).first().hover()
    await page.getByRole('button', { name: `Remove ${title}` }).first().click()
  }
  await remove('Gone')
  check('a session whose repository and worktree are gone can be removed', await until(() => titles() === 'Alpha,Left'), `${titles()} ${JSON.stringify(await questions.asked())}`)
  await page.locator('.archive-undo').getByRole('button', { name: 'Undo' }).click()
  check('and put back', await until(() => titles() === 'Alpha,Gone,Left'), titles())
  await remove('Left')
  check('one whose worktree folder is still there can be removed', await until(() => titles() === 'Alpha,Gone'), `${titles()} ${JSON.stringify(await questions.asked())}`)
  check('its files are kept', existsSync(join(left, 'notes.txt')))
  check('and it says so', await until(async () => (await questions.asked()).some((q) => q.includes('were kept') && q.includes(left))), JSON.stringify(await questions.asked()))
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
