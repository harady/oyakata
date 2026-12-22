// A window opened on an empty workbench shows how the sessions left running are, as any other does:
// their statuses do not wait for a session to be shown in it. Drives a build of the app with
// Playwright, hidden like layout.e2e.mjs.
//
//   pnpm build && node e2e/status-empty-window.e2e.mjs
//
// The session host is a stand-in, a process of its own: it says that it runs one session, which
// works, runs nothing, and ends when asked to.
import { _electron as electron } from 'playwright-core'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('status-empty-window-')
const work = join(userData, 'work')
mkdirSync(work)
const roomFile = join(userData, 'room.json')
writeFileSync(roomFile, JSON.stringify({ freeMB: 20_000, totalMB: 60_000, busy: 0.1 }))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await fn()) return true
  return false
}

const pipe = process.platform === 'win32' ? `\\\\.\\pipe\\oyakata-e2e-empty-window-${process.pid}` : join(userData, 'stand-in.sock')
const listening = join(userData, 'listening')
const standIn = join(userData, 'stand-in-host.mjs')
writeFileSync(
  standIn,
  `import { createServer } from 'node:net'
import { writeFileSync } from 'node:fs'
const line = (m) => JSON.stringify(m) + '\\n'
const session = { id: 's_behind', pid: process.pid }
createServer((socket) => {
  let rest = ''
  socket.on('error', () => {})
  socket.setEncoding('utf8').on('data', (d) => {
    rest += d
    for (let i = rest.indexOf('\\n'); i >= 0; i = rest.indexOf('\\n')) {
      const m = JSON.parse(rest.slice(0, i))
      rest = rest.slice(i + 1)
      if (m.t === 'hello') socket.write(line({ t: 'hello', protocol: 1, pid: process.pid, terminals: [{ ...session, status: 'working', source: 'hooks' }], keepsStatus: true, shellAfter: true, reads: true }))
      if (m.t === 'stop') process.exit(0)
    }
  })
}).listen(${JSON.stringify(pipe)}, () => writeFileSync(${JSON.stringify(listening)}, ''))
`,
)
const host = spawn(process.execPath, [standIn], { stdio: 'ignore', windowsHide: true })
await until(() => existsSync(listening))
writeFileSync(join(userData, 'session-host.json'), JSON.stringify({ pid: host.pid, pipe, token: randomBytes(32).toString('hex') }))
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    activeWorkbenchId: 'wb_empty',
    workbenches: [
      { id: 'wb_empty', name: 'Empty', layout: { kind: 'pane', id: 'p_1', sessionId: null } },
      { id: 'wb_behind', name: 'Behind', layout: { kind: 'pane', id: 'p_2', sessionId: 's_behind' } },
    ],
    sessions: [
      { id: 's_behind', vendor: 'claude', cwd: work, title: 'Not shown yet', createdAt: 1, view: 'terminal' },
    ],
  }),
)

const app = await electron.launch({
  executablePath: electronPath,
  args: [...rootArgs, appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TEST_SYSTEM_ROOM: roomFile },
})
try {
  const page = await app.firstWindow()
  await page.locator('.sidebar').waitFor({ timeout: 40_000 })
  const status = () => page.locator('.sidebar .session', { hasText: 'Not shown yet' }).first().locator('.status').getAttribute('title')
  check('a session at work shows as working, with no session shown in the window', await until(async () => (await status()) === 'Working'), String(await status()))
} finally {
  await closeApp(app)
  host.kill()
}
process.exit(failed ? 1 : 0)
