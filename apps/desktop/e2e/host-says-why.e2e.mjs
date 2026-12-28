// End-to-end check that the app's log says why its session host went: one that ends by an error of its
// own names the kind of error and where it was, and one ended from outside is said to have given no
// reason, with what the app saw of it. Neither line holds what the error said, or a folder. Drives a
// build of the app with Playwright, hidden like layout.e2e.mjs; the host is the real one, in a script
// that throws when a file appears.
//
//   pnpm build && pnpm e2e host-says-why

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const data = tempFolder()
const work = join(data, 'work')
mkdirSync(work)
const throwNow = join(data, 'throw-now')

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}
const read = (...path) => (existsSync(join(data, ...path)) ? readFileSync(join(data, ...path), 'utf8') : '')
const lost = () => read('logs', 'main.log').split('\n').filter((line) => line.includes('The session host stopped on its own'))
const hostPid = () => JSON.parse(read('session-host.json') || '{}').pid ?? 0

const host = join(data, 'throwing-host.cjs')
writeFileSync(host, `const fs = require('node:fs')
require(${JSON.stringify(join(appDir, 'out', 'main', 'host.js'))})
setInterval(() => {
  if (!fs.existsSync(${JSON.stringify(throwNow)})) return
  fs.rmSync(${JSON.stringify(throwNow)})
  throw Object.assign(new RangeError('words of a conversation'), { code: 'STAND_IN' })
}, 100)
`)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  trustedFolders: [work],
  sessions: [
    { id: 's_one', vendor: 'shell', cwd: work, title: 'One', createdAt: 1 },
    { id: 's_two', vendor: 'shell', cwd: work, title: 'Two', createdAt: 2 },
  ],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p0', sessionId: 's_one' }, { kind: 'pane', id: 'p1', sessionId: 's_two' }] } }],
  activeWorkbenchId: 'wb',
}))
const app = await electron.launch({
  executablePath: electronPath,
  args: [...rootArgs, appDir],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', OYAKATA_HOST_SCRIPT: host, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: join(data, 'codex-home') },
})
try {
  const page = await app.firstWindow()
  const prompts = async () => (await page.locator('.xterm-rows').allInnerTexts()).filter((text) => /[>$#%]\s*$/.test(text.trimEnd())).length
  check('two terminals run in the host', (await until(async () => (await prompts()) === 2, 40_000)) && hostPid() > 0, String(hostPid()))

  const first = hostPid()
  writeFileSync(throwNow, '')
  check('an error ends the host', await until(() => !alive(first)))
  check('the log says so once', (await until(() => lost().length > 0)) && lost().length === 1, lost().join('\n'))
  const own = lost()[0] ?? ''
  check('with the kind of error and where it was', /an error nothing took \(RangeError STAND_IN at \S+\.cjs:\d+:\d+/.test(own), own)
  check('what ran, and what the host used', /running 2 programs, using [1-9]\d* MB \(heap [1-9]\d* MB\)/.test(own), own)
  check('and its exit code', own.includes('its exit code 1'), own)
  check('but not what the error said, nor a folder', !!own && !own.includes('conversation') && !own.includes(basename(data)) && !own.includes('work'), own)
  check('the host’s note of it is gone', !existsSync(join(data, 'session-host-end.json')))

  await page.getByRole('button', { name: 'Restart', exact: true }).first().click()
  check('a terminal started again runs in a new host', (await until(() => hostPid() > 0 && hostPid() !== first && alive(hostPid()))) && (await until(async () => (await prompts()) > 0, 40_000)), String(hostPid()))
  const second = hostPid()
  // The program alone, by its number: as another program would end it.
  if (second && second !== first) process.kill(second, 'SIGKILL')
  check('one ended from outside is told of too', await until(() => lost().length === 2), lost().join('\n'))
  const outside = lost()[1] ?? ''
  check('as one that gave no reason', outside.includes('it left no reason (it may have been ended from outside, or have crashed)'), outside)
  check('with what the app saw of it', /it ran 1 programs/.test(outside) && /its exit code (1|SIGKILL)/.test(outside) && /it used [1-9]\d* MB \(heap [1-9]\d* MB\) \d+ s before/.test(outside), outside)
  console.log(own)
  console.log(outside)
} finally {
  rmSync(throwNow, { force: true })
  await closeApp(app)
}
check('a host the app ends leaves no note, and is not told of', lost().length === 2 && !existsSync(join(data, 'session-host-end.json')), lost().join('\n'))

if (failed) {
  console.error(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('All checks passed')
