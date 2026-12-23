// What a session host left running says right after its greeting reaches the app, though both arrive
// together (the app is busy as it opens): a session that began to work in that moment shows as
// working. A terminal it starts only after the app stopped waiting for it is ended, not left to run
// unseen, unless its session was started again. And when that host goes by itself, the sessions it
// ran, not shown yet, show as ended.
// Drives a build of the app with Playwright, hidden like layout.e2e.mjs.
//
//   pnpm build && node e2e/host-greeting.e2e.mjs
//
// The host is a stand-in, a process of its own: it answers the app's hello with its greeting and
// the change of status in one piece, runs nothing, answers the starts of the two shells in front only
// when told to, and ends when asked to.
import { _electron as electron } from 'playwright-core'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('host-greeting-')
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

const pipe = process.platform === 'win32' ? `\\\\.\\pipe\\oyakata-e2e-greeting-${process.pid}` : join(userData, 'stand-in.sock')
const listening = join(userData, 'listening')
const answerFile = join(userData, 'answer')
const heardFile = join(userData, 'heard.txt')
const heard = () => (existsSync(heardFile) ? readFileSync(heardFile, 'utf8').split('\n').filter(Boolean) : [])
const standIn = join(userData, 'stand-in-host.mjs')
writeFileSync(
  standIn,
  `import { createServer } from 'node:net'
import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
const first = new Map()
const line = (m) => JSON.stringify(m) + '\\n'
const session = { id: 's_behind', pid: process.pid }
const cut = { id: 's_cut_😀', pid: process.pid }
createServer((socket) => {
  let rest = ''
  socket.on('error', () => {})
  socket.setEncoding('utf8').on('data', (d) => {
    rest += d
    for (let i = rest.indexOf('\\n'); i >= 0; i = rest.indexOf('\\n')) {
      const m = JSON.parse(rest.slice(0, i))
      rest = rest.slice(i + 1)
      if (m.t === 'hello') {
        const terminals = [session, cut].map((s) => ({ ...s, status: 'waiting', source: 'hooks' }))
        const said = Buffer.from(line({ t: 'hello', protocol: 1, pid: process.pid, terminals, keepsStatus: true, shellAfter: true, reads: true }) + [session, cut].map((s) => line({ t: 'status', ...s, status: 'working', source: 'hooks' })).join(''))
        // The piece ends inside the last character of the other session's ID; the rest comes later.
        const at = said.lastIndexOf(Buffer.from('😀')) + 2
        socket.write(said.subarray(0, at))
        setTimeout(() => socket.write(said.subarray(at)), 500)
      }
      if (m.t === 'spawn' || m.t === 'kill') appendFileSync(${JSON.stringify(heardFile)}, m.t + ' ' + m.id + '\\n')
      const started = (rid) => socket.write(line({ t: 'spawned', rid, ok: true, pid: process.pid }))
      if (m.t === 'spawn' && first.has(m.id)) {
        // Started again: the first is answered now, late, then this one.
        started(first.get(m.id))
        started(m.rid)
        socket.write(line({ t: 'status', id: m.id, pid: process.pid, status: 'waiting', source: 'none' }))
      } else if (m.t === 'spawn') {
        first.set(m.id, m.rid)
        if (m.id === 's_front') {
          const wait = setInterval(() => {
            if (!existsSync(${JSON.stringify(answerFile)})) return
            clearInterval(wait)
            started(m.rid)
          }, 200)
        }
      }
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
    activeWorkbenchId: 'wb_front',
    workbenches: [
      { id: 'wb_front', name: 'Front', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [50, 50], children: [{ kind: 'pane', id: 'p_1', sessionId: 's_front' }, { kind: 'pane', id: 'p_3', sessionId: 's_again' }] } },
      { id: 'wb_behind', name: 'Behind', layout: { kind: 'pane', id: 'p_2', sessionId: 's_behind', tabs: ['s_behind', 's_cut_😀'] } },
    ],
    sessions: [
      { id: 's_front', vendor: 'shell', cwd: work, title: 'In front', createdAt: 1 },
      { id: 's_again', vendor: 'shell', cwd: work, title: 'Started again', createdAt: 4 },
      { id: 's_behind', vendor: 'claude', cwd: work, title: 'Not shown yet', createdAt: 2, view: 'terminal' },
      { id: 's_cut_😀', vendor: 'claude', cwd: work, title: 'Cut in two', createdAt: 3, view: 'terminal' },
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
  const status = (title = 'Not shown yet') => page.locator('.sidebar .session', { hasText: title }).first().locator('.status').getAttribute('title')
  check('a status said right after the greeting is shown', await until(async () => (await status()) === 'Working'), String(await status()))
  check('and one whose line was cut inside a character by the end of that piece', await until(async () => (await status('Cut in two')) === 'Working'), String(await status('Cut in two')))

  const pane = (title) => page.locator('.pane', { hasText: title }).first()
  const gaveUp = (title) => until(async () => (await pane(title).innerText()).includes('did not start'), 30_000)
  check('the app stops waiting for terminals the host does not start', (await gaveUp('In front')) && (await gaveUp('Started again')), heard().join())
  writeFileSync(answerFile, '')
  check('one it starts after all is ended', await until(() => heard().includes('kill s_front')), heard().join())
  await pane('Started again').getByRole('button', { name: 'Restart', exact: true }).click()
  check('one started again meanwhile runs on', (await until(async () => (await status('Started again')) !== 'Exited' && heard().filter((h) => h === 'spawn s_again').length === 2)) && (await new Promise((r) => setTimeout(r, 1500)), !heard().includes('kill s_again')), `${heard()} ${await status('Started again')}`)

  host.kill()
  check('once the host has gone by itself, the session shows as ended', await until(async () => (await status()) === 'Exited'), String(await status()))
} finally {
  await closeApp(app)
  host.kill()
}
process.exit(failed ? 1 : 0)
