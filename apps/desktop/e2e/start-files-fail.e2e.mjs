// End-to-end check of agents whose settings files cannot be written as they start (no room on the
// disk, say): each says why it did not start, and Restart starts it once the files can be
// written. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/start-files-fail.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)
const started = join(userData, 'started.txt')
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(standIn, `import { appendFileSync } from 'node:fs'
appendFileSync(${JSON.stringify(started)}, process.argv.slice(2).join(' ') + '\\n')
process.stdout.write('ready\\r\\n')
process.stdin.resume()
setInterval(() => {}, 1000)
`)
// The sessions started, by the settings file each is given (the app also asks for its version and sign-in).
const starts = () => (existsSync(started) ? readFileSync(started, 'utf8').split('\n').flatMap((line) => line.match(/session-hooks[\\/](\w+)/)?.[1] ?? []) : [])
const session = (id, vendor, title, more = {}) => ({ id, vendor, cwd: work, title, createdAt: 1, ...more })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [session('s_shell', 'shell', 'Shell'), session('s_claude', 'claude', 'Claude tab'), session('s_chat', 'claude', 'Claude chat', { view: 'chat', chatOnly: true })],
  // Those of Claude Code are in no pane: they start when they are opened, not with the app.
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_shell' } }],
  activeWorkbenchId: 'wb',
  settings: { trustedFolders: [work], commands: { claude: `node "${standIn}"` } },
}))
// Files where the folders of these sessions' settings would go: nothing can be written there.
const inTheWay = ['s_claude', 's_chat'].map((id) => join(userData, 'session-hooks', id))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    if (await Promise.resolve().then(fn).catch(() => false)) return true
  }
  return false
}
const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [...rootArgs, appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane', { timeout: 40_000 })
  const pane = page.locator('.pane').first()
  // The shell starts once the app has cleared what an earlier run left there.
  await until(async () => /[>$]\s*$/.test((await pane.locator('.xterm-rows').innerText()).trimEnd()))
  mkdirSync(join(userData, 'session-hooks'), { recursive: true })
  for (const path of inTheWay) writeFileSync(path, '')
  const open = (title) => page.locator('.sidebar .session', { hasText: title }).first().click()
  await open('Claude tab')
  check('the terminal says why it did not start', await until(async () => /Could not start: .*(EEXIST|ENOTDIR)/.test((await pane.innerText()).replace(/\s+/g, ' '))), await pane.innerText())
  await open('Claude chat')
  check('and so does the chat', await until(async () => /EEXIST|ENOTDIR/.test(await pane.innerText())), await pane.innerText())
  check('neither agent started', !starts().length, JSON.stringify(starts()))

  for (const path of inTheWay) rmSync(path, { force: true })
  await pane.getByRole('button', { name: 'Restart', exact: true }).first().click()
  check('once they can be written, Restart starts the chat', await until(() => starts().includes('s_chat')), await pane.innerText())
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
