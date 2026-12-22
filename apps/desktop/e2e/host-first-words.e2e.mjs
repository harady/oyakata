// What a session says as it starts reaches it even when the app is busy at that moment: the session
// host's word that it runs, its first output and its end then arrive together, all at once. Its
// first words are drawn, and one that ends right away shows as ended, saying why. Drives a build of
// the app with Playwright, hidden like layout.e2e.mjs.
//
//   pnpm build && node e2e/host-first-words.e2e.mjs
//
// No real agent is started: the stand-in says a few words once and waits, or fails at once.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('host-first-words-')
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(
  standIn,
  String.raw`import { basename } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args.includes('--version') ? '2.1.334 (Claude Code)' : '{"loggedIn":true}')
  process.exit(0)
}
if (basename(process.cwd()) === 'ends') {
  process.stderr.write('It cannot go on\n')
  process.exit(3)
}
process.stdout.write('FIRST WORDS\r\n')
setInterval(() => {}, 1000)
`,
)
const folder = (name) => {
  const path = join(userData, name)
  mkdirSync(path, { recursive: true })
  return path
}
const pane = (id) => ({ kind: 'pane', id: `p_${id}`, sessionId: id })
const chosen = { launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions' }
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    activeWorkbenchId: 'wb_empty',
    workbenches: [
      { id: 'wb_empty', name: 'Empty', layout: pane(null) },
      { id: 'wb_words', name: 'Words', layout: pane('s_words') },
      { id: 'wb_ends', name: 'Ends', layout: pane('s_ends') },
    ],
    sessions: [
      { id: 's_words', vendor: 'claude', cwd: folder('words'), title: 'Says a word', createdAt: 1, view: 'terminal', ...chosen },
      { id: 's_ends', vendor: 'claude', cwd: folder('ends'), title: 'Fails at once', createdAt: 2, view: 'chat', chatOnly: true, ...chosen },
    ],
    settings: { commands: { claude: `node '${standIn}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await fn()) return true
  return false
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [...rootArgs, appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
try {
  const page = await app.firstWindow()
  await page.locator('.sidebar').waitFor({ timeout: 40_000 })
  // The app is busy from the moment it has asked for a session until after the session has spoken.
  await app.evaluate(() => {
    const { Socket } = process.getBuiltinModule('node:net')
    const write = Socket.prototype.write
    globalThis.busyStarts = 0
    Socket.prototype.write = function (data, ...rest) {
      const wrote = write.call(this, data, ...rest)
      if (typeof data === 'string' && data.startsWith('{"t":"spawn"')) {
        globalThis.busyStarts++
        setImmediate(() => {
          for (const end = Date.now() + 4000; Date.now() < end; );
        })
      }
      return wrote
    }
  })
  const open = (name) => page.locator('.sidebar').getByText(name, { exact: true }).first().click()
  const shown = () => page.locator('.pane').first().innerText()

  await open('Words')
  await until(() => app.evaluate(() => globalThis.busyStarts === 1))
  const screen = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
  check('the first words of a session started while the app is busy are drawn', await until(async () => (await screen()).includes('FIRST WORDS')), JSON.stringify((await screen()).trim()))

  await open('Ends')
  await until(() => app.evaluate(() => globalThis.busyStarts === 2))
  check('one that ends right away shows why it ended', await until(async () => (await shown()).includes('It cannot go on')), JSON.stringify((await shown()).slice(0, 400)))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
