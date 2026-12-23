// End-to-end check of a scheduled task whose folder is on another machine: due while that machine is
// out of reach, its run waits; once the machine is reached, it starts there, once, and its agent is
// told its permission mode. Hidden like layout.e2e.mjs.
//
// The other machine is this one, with another home folder, behind a stand-in for `ssh` (as for
// far-folder.e2e.mjs), so it is checked on Linux only. Node is downloaded from nodejs.org.
//
//   pnpm build && pnpm e2e far-schedule

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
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
const root = realpathSync(tempFolder('far-schedule-'))
const home = join(root, 'home')
const there = join(root, 'there')
const bin = join(root, 'bin')
const api = join(there, 'api')
const down = join(root, 'down')
for (const folder of [join(home, '.ssh'), bin, join(there, 'bin'), api]) mkdirSync(folder, { recursive: true })
writeFileSync(join(home, '.ssh', 'config'), 'Host dev-box\n  User me\n')
writeFileSync(join(there, '.bashrc'), 'PATH=$HOME/bin:$PATH\n')
writeFileSync(join(there, '.bash_profile'), '. ~/.bashrc\n')
writeFileSync(join(there, 'bin', 'claude'), `#!/bin/sh
if [ "$1" = auth ]; then echo '{"loggedIn": true}'; exit; fi
echo "$PWD $*" >> "$HOME/started.txt"
exec cat
`, { mode: 0o755 })
writeFileSync(join(bin, 'ssh'), `#!/bin/sh
if [ -e '${down}' ]; then echo "ssh: connect to host dev-box port 22: Network is unreachable" >&2; exit 255; fi
for last; do :; done
export HOME='${there}'
cd && exec /bin/sh -c "$last"
`, { mode: 0o755 })
const place = `ssh://dev-box${api}`
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
  settings: { trustedFolders: [place] },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_'))), HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}`, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '', OYAKATA_SCHEDULED_APART_TRY_MS: '2000' }
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env })

let app = await launch()
try {
  let page = await app.firstWindow({ timeout: 40_000 })
  const connected = await page.evaluate(() => window.oyakata.connectMachine({ kind: 'ssh', name: 'dev-box' }, true))
  check('the person connects to that machine', connected.ok, JSON.stringify(connected))
  check('the app closes by itself', await closeApp(app, 'first'))

  // A task that was due an hour ago at most, and a machine that does not answer.
  const created = Date.now() - 2 * 60 * 60_000
  writeFileSync(join(userData, 'scheduled-tasks.json'), JSON.stringify({ tasks: [{ id: 'far', name: 'Look there', enabled: true, schedule: { kind: 'cron', expression: '0 * * * *' }, vendor: 'claude', cwd: place, prompt: 'Look around', createdAt: created }], runs: {}, checkedAt: { far: created } }))
  writeFileSync(down, '')
  app = await launch()
  page = await app.firstWindow({ timeout: 40_000 })
  const runs = async () => ((await page.evaluate(() => window.oyakata.scheduledTasks())).runs.far ?? []).filter((r) => r.status !== 'skipped-missed')
  const sessions = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions
  const startedThere = () => (existsSync(join(there, 'started.txt')) ? readFileSync(join(there, 'started.txt'), 'utf8').trim().split('\n') : [])
  await page.waitForTimeout(12_000)
  check('out of reach, no run counts as started', (await runs()).length === 0, JSON.stringify(await runs()))
  check('nor is a session made for it', sessions().length === 0, JSON.stringify(sessions()))

  rmSync(down)
  check('reached, it starts there', await until(() => startedThere().length > 0, 60_000), JSON.stringify(await runs()))
  check('in its folder, told its permission mode', startedThere()[0]?.startsWith(`${api} `) && / --permission-mode manual\b/.test(startedThere()[0]), startedThere()[0])
  await page.waitForTimeout(6_000)
  check('once', startedThere().length === 1 && (await runs()).map((r) => r.status).join() === 'started', JSON.stringify([startedThere(), await runs()]))
} finally {
  check('the app closes by itself', await closeApp(app, 'last'))
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
