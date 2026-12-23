// End-to-end check of the sessions left running on another machine: closed, the app leaves them
// running there; opened again, it takes up those it still has, and ends those removed meanwhile,
// before or after their machine is reached. A machine whose parts are gone (made anew under the
// same name, say) gets them again. Hidden like layout.e2e.mjs.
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
for (const folder of [join(home, '.ssh'), bin, ...NAMES.map((name) => join(there, name))]) mkdirSync(folder, { recursive: true })
writeFileSync(join(home, '.ssh', 'config'), 'Host dev-box\n  User me\n')
writeFileSync(join(bin, 'ssh'), `#!/bin/sh\nfor last; do :; done\nexport HOME='${there}'\ncd && exec /bin/sh -c "$last"\n`, { mode: 0o755 })
const env = { ...process.env, HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}`, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '1' }

const session = (name) => ({ id: `s_${name}`, vendor: 'shell', cwd: `ssh://dev-box${join(there, name)}`, title: name, createdAt: 1 })
const pane = (name) => ({ kind: 'pane', id: `p_${name}`, sessionId: `s_${name}` })
const stateFile = join(userData, 'state.json')
const state = (names, layout) => writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: names.map(session),
  workbenches: [{ id: 'wb_main', name: 'Main', layout }],
  activeWorkbenchId: 'wb_main',
  settings: {},
}))
state(NAMES, { kind: 'split', id: 'sp_1', direction: 'row', sizes: [1 / 3, 1 / 3, 1 / 3], children: NAMES.map(pane) })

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
const said = () => JSON.stringify(Object.fromEntries(NAMES.map((name) => [name, shellIn(name) ?? null])))
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env })
/** The session host there, by the note it leaves. */
const hostThere = () => {
  const data = join(there, '.oyakata', 'data')
  return JSON.parse(readFileSync(join(data, readdirSync(data)[0], 'session-host.json'), 'utf8')).pid
}

let app = await launch()
try {
  await app.firstWindow({ timeout: 40_000 })
  check('three shells start there', await until(() => NAMES.every(shellIn), 120_000), said())
  const first = Object.fromEntries(NAMES.map((name) => [name, shellIn(name)]))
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

  // The machine is made anew: its host is gone, and all that was put there.
  process.kill(hostThere(), 'SIGKILL')
  const pane1 = page.locator('.pane').first()
  check('the connection going is told', await until(async () => (await pane1.innerText()).includes('was lost'), 30_000), (await pane1.innerText()).slice(-400))
  renameSync(join(there, '.oyakata'), join(there, 'put-away'))
  const again = async () => {
    const button = page.getByRole('button', { name: 'Restart', exact: true }).first()
    if (await button.isVisible()) await button.click()
  }
  await again()
  await page.waitForTimeout(3000)
  if (!existsSync(join(there, '.oyakata', 'host'))) await again()
  check('its parts are put there again, and the session starts', await until(() => shellIn('kept') && shellIn('kept') !== first.kept, 60_000), `${said()} ${(await pane1.innerText()).slice(-400)}`)
} finally {
  check('the app closes by itself', await closeApp(app, 'second', 30_000, { leaves: true }))
  try {
    process.kill(hostThere(), 'SIGTERM')
  } catch {
    // It ended.
  }
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
