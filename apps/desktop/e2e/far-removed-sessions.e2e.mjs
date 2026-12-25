// End-to-end check of the sessions left running on another machine: closed, the app leaves them
// running there; opened again, it takes up those it still has, with what they
// printed and at the size they are shown at now, and ends those removed meanwhile, before or after their machine is reached. One started since the app opened runs on through a cut
// connection, though the app's saved state does not name it yet. A machine whose parts are gone (made anew under the
// same name, say) gets them again. A conversation kept of a session removed there is listed in the
// history without the machine being reached. Hidden like layout.e2e.mjs.
//
// The other machine is this one, with another home folder, behind a stand-in for `ssh` that runs
// what it is given in a shell here (as for far-folder.e2e.mjs), so it is checked on Linux only.
// Node is downloaded from nodejs.org.
//
//   pnpm build && pnpm e2e far-removed-sessions

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

if (process.platform !== 'linux') {
  console.log('skipped: it needs Linux')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const root = realpathSync(tempFolder('far-removed-'))
const home = join(root, 'home')
const there = join(root, 'there')
const bin = join(root, 'bin')
const NAMES = ['kept', 'behind', 'gone']
const NEW = 'new'
for (const folder of [join(home, '.ssh'), bin, ...[...NAMES, NEW].map((name) => join(there, name))]) mkdirSync(folder, { recursive: true })
writeFileSync(join(home, '.ssh', 'config'), 'Host dev-box\n  User me\n')
writeFileSync(join(bin, 'ssh'), `#!/bin/sh\necho run >> '${join(root, 'ssh-runs')}'\nfor last; do :; done\nexport HOME='${there}'\ncd && exec /bin/sh -c "$last"\n`, { mode: 0o755 })
const env = { ...process.env, HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}`, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '1' }

const session = (name) => ({ id: `s_${name}`, vendor: 'shell', cwd: `ssh://dev-box${join(there, name)}`, title: name, createdAt: 1 })
const pane = (name) => ({ kind: 'pane', id: `p_${name}`, sessionId: `s_${name}` })
const stateFile = join(userData, 'state.json')
const state = (names, layout, more = {}) => writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: names.map(session),
  workbenches: [{ id: 'wb_main', name: 'Main', layout }],
  activeWorkbenchId: 'wb_main',
  settings: {},
  ...more,
}))

/** How often `ssh` was run. */
const sshRuns = () => existsSync(join(root, 'ssh-runs')) ? readFileSync(join(root, 'ssh-runs'), 'utf8').trim().split('\n').length : 0
const kept = { id: 'far:claude:5a1e0000-4444-4222-8333-444455556666', vendor: 'claude', conversation: '5a1e0000-4444-4222-8333-444455556666', cwd: `ssh://dev-box${join(there, 'kept')}`, title: 'Tidy the boat list', createdAt: 1, updatedAt: 2 }
state([], { kind: 'pane', id: 'p_1', sessionId: null }, { farConversations: [kept] })
const startState = () => state(NAMES, { kind: 'split', id: 'sp_1', direction: 'row', sizes: [1 / 3, 1 / 3, 1 / 3], children: NAMES.map(pane) })

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const runs = (pid) => {
  try {
    // One that ended and is not reaped yet runs no more.
    return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, 'utf8'))
  } catch {
    return false
  }
}
/** The shell a session runs there: the first process working in its folder. */
const shellIn = (name) => readdirSync('/proc').filter((id) => /^\d+$/.test(id)).map(Number).sort((a, b) => a - b).find((pid) => {
  try {
    return readlinkSync(`/proc/${pid}/cwd`) === join(there, name) && runs(pid)
  } catch {
    return false
  }
})
const said = () => JSON.stringify(Object.fromEntries([...NAMES, NEW].map((name) => [name, shellIn(name) ?? null])))
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env })
/** The connections to that machine's session host. */
const connections = () => readdirSync('/proc').filter((id) => /^\d+$/.test(id)).map(Number).filter((pid) => {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(`${there}/.oyakata/host/`) && readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('connect.js') && runs(pid)
  } catch {
    return false
  }
})
/** The session host there, by the note it leaves. */
const hostThere = () => {
  const data = join(there, '.oyakata', 'data')
  return JSON.parse(readFileSync(join(data, readdirSync(data)[0], 'session-host.json'), 'utf8')).pid
}

// The history lists what was had there, and finds it, without reaching that machine.
{
  const app = await launch()
  const page = await app.firstWindow({ timeout: 40_000 })
  await page.locator('.side-toggle').click()
  const side = page.locator('.right-side')
  await side.getByRole('tab', { name: 'History' }).click()
  await side.getByRole('radio', { name: 'All' }).click()
  const row = side.locator('.history-row').filter({ hasText: kept.title })
  check('a conversation had there is listed', await until(() => row.isVisible()), await side.innerText().catch(() => ''))
  await row.locator('.history-head').click()
  await side.getByRole('searchbox').fill('boat')
  await page.waitForTimeout(3000)
  check('found by its title', await row.isVisible())
  check('and the machine is not reached for it', sshRuns() === 0, String(sshRuns()))
  check('the app with only the history closes by itself', await closeApp(app, 'history', 30_000))
}
startState()

let app = await launch()
try {
  const before = await app.firstWindow({ timeout: 40_000 })
  check('three shells start there', await until(() => NAMES.every(shellIn), 120_000), said())
  check('which reaches the machine', sshRuns() > 0)
  const first = Object.fromEntries(NAMES.map((name) => [name, shellIn(name)]))
  const type = async (of, line) => {
    await of.locator('.xterm').click()
    await before.keyboard.type(line)
    await before.keyboard.press('Enter')
  }
  /** How many columns the terminal shown first has there. */
  const columns = () => Number(readFileSync(join(there, 'kept', 'size'), 'utf8').trim().split(' ')[1])
  const keptPane = before.locator('.pane').filter({ has: before.locator('.tab', { hasText: 'kept' }) })
  // A prompt of more than one line is drawn over what is above it when the width changes.
  await type(keptPane, `PS1='$ '; stty size > size; echo "said $((40+2)) before"`)
  const shows = (of) => until(async () => (await of.locator('.xterm-rows').innerText()).replace(/\s+/g, '').includes('said42before'))
  check('the one shown prints there', (await shows(keptPane)) && columns() > 0, (await keptPane.innerText()).slice(-400))
  const narrow = columns()
  check('the app closes by itself', await closeApp(app, 'first', 30_000, { leaves: true }))
  // Nothing after this means anything without them.
  if (failed) throw new Error('they did not start')
  check('and leaves them running', NAMES.every((name) => runs(first[name])), said())

  // One is removed while that machine is not reached; another has no pane that would take it up.
  state(['kept', 'behind'], pane('kept'))
  app = await launch()
  const page = await app.firstWindow({ timeout: 40_000 })
  check('once the machine is reached, the one removed meanwhile ends there', await until(() => !runs(first.gone), 60_000), said())
  check('the others run on', runs(first.kept) && runs(first.behind), said())
  await page.evaluate(() => window.oyakata.kill('s_behind'))
  check('one removed before it was taken up ends there', await until(() => !runs(first.behind)), said())
  check('and the one shown runs on', runs(first.kept), said())

  const pane1 = page.locator('.pane').first()
  const text = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
  check('it shows what it printed before', await shows(pane1), (await text()).slice(-400))
  check('once', (await text()).split('said 42 before').length === 2, (await text()).slice(-400))
  await pane1.locator('.xterm').click()
  await page.keyboard.type('stty size > size')
  await page.keyboard.press('Enter')
  check('and runs at the size it is shown at now, alone in the window', await until(() => columns() > narrow * 2), `${narrow} ${columns()}`)
  const lost = () => until(async () => ((await text()).match(/was lost/g) ?? []).length > 0, 30_000)
  const again = async () => {
    const button = page.getByRole('button', { name: 'Restart', exact: true }).first()
    if (await button.isVisible()) await button.click()
  }

  // One started now, which the app's list of sessions never names: as when the connection goes at once.
  const started = await page.evaluate((cwd) => window.oyakata.spawn({ sessionId: 's_new', vendor: 'shell', cwd, command: '', cols: 80, rows: 24 }), session(NEW).cwd)
  check('a session starts there', started.ok && (await until(() => shellIn(NEW))), JSON.stringify(started))
  const fresh = shellIn(NEW)
  for (const pid of connections()) process.kill(pid, 'SIGKILL')
  check('the connection going is told', await lost(), (await text()).slice(-400))
  await again()
  check('it is made again', await until(() => connections().length > 0, 30_000))
  // Long enough for what is ended on reaching it to have ended.
  await page.waitForTimeout(3000)
  check('the one started meanwhile runs on', runs(fresh), said())
  check('and so does the one shown', runs(first.kept) && shellIn('kept') === first.kept, said())

  // The machine is made anew: its host is gone, and all that was put there.
  process.kill(hostThere(), 'SIGKILL')
  check('the connection going is told again', await lost(), (await text()).slice(-400))
  renameSync(join(there, '.oyakata'), join(there, 'put-away'))
  await again()
  await page.waitForTimeout(3000)
  if (!existsSync(join(there, '.oyakata', 'host'))) await again()
  check('its parts are put there again, and the session starts', await until(() => shellIn('kept') && shellIn('kept') !== first.kept, 60_000), `${said()} ${(await pane1.innerText()).slice(-400)}`)

  // Stopped in the Resource manager, and still shown.
  await page.evaluate(() => window.oyakata.endProcess('s_kept'))
  check('stopped, it ends there', await until(() => !shellIn('kept')), said())
  const restart = pane1.getByRole('button', { name: 'Restart', exact: true })
  check('and can be started again where it is shown', await until(() => restart.isVisible()), (await pane1.innerText()).slice(-400))
  await restart.click()
  check('which starts it there', await until(() => shellIn('kept'), 60_000), said())
} finally {
  check('the app closes by itself', await closeApp(app, 'second', 30_000, { leaves: true }))
  try {
    const host = hostThere()
    process.kill(host, 'SIGTERM')
    await until(() => !runs(host))
  } catch {
    // It ended.
  }
  check('its connections there end', await until(() => connections().length === 0), connections().join())
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
