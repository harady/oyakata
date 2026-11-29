// End-to-end check that the app starts and quits while a folder of its hook settings cannot be
// removed, as when an agent's process still has it open. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. A process whose working folder is inside the app's
// session-hooks folder holds it: Windows does not remove a folder a process works in.

import { _electron as electron } from 'playwright-core'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = mkdtempSync(join(tmpdir(), 'oyakata-e2e-'))
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failed++
}
const within = (promise, ms) => Promise.race([promise.then(() => true, () => false), new Promise((r) => setTimeout(() => r(false), ms))])

// Left from an earlier run, and held.
const held = join(userData, 'session-hooks', 's_held')
mkdirSync(held, { recursive: true })
writeFileSync(join(held, 'settings.json'), '{}')
const holder = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)'], { cwd: held, stdio: 'ignore' })

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const errors = []
app.process().stderr?.on('data', (d) => errors.push(String(d)))
try {
  const page = await app.firstWindow({ timeout: 20_000 }).catch(() => null)
  const started = !!page && await page.locator('.sidebar').waitFor({ timeout: 20_000 }).then(() => true, () => false)
  check('the app starts though a folder it clears at start is in use', started)
} finally {
  const closed = await within(app.close(), 20_000)
  check('and quits, clearing what it can', closed)
  const uncaught = errors.join('').match(/Uncaught Exception[\s\S]{0,200}/)
  check('without an error in its main process', !uncaught, uncaught?.[0])
  // A main process that failed to start or to quit is stopped with all of its own processes.
  if (!closed) {
    const pid = app.process().pid
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    else app.process().kill('SIGKILL')
  }
  holder.kill()
  await new Promise((r) => setTimeout(r, 500))
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
