// End-to-end check that an error nothing caught in a test run's main process is written down for
// the run of the checks (OYAKATA_E2E_UNCAUGHT, which run-all reads to fail the check that caused
// it), and that the app goes on without showing the system's error box. Drives a build of the app
// with Playwright.
//
//   pnpm build && node e2e/uncaught.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. Its own file, not run-all's: the error made here on purpose
// must not fail this check.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const told = join(userData, 'uncaught.log')
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({ version: 2, sessions: [], workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'wb' }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 10_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test().catch(() => false)) return true
    await sleep(150)
  }
  return false
}
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_E2E_UNCAUGHT: told },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane')
  check('nothing is written while nothing went wrong', !existsSync(told))
  // Thrown later, outside anything that could catch it.
  await app.evaluate(() => {
    setTimeout(() => {
      throw new Error('made on purpose by uncaught.e2e')
    }, 0)
  })
  check('an error nothing caught is written down, with where it was thrown', await until(async () => existsSync(told) && /made on purpose by uncaught\.e2e[\s\S]*\n\s+at /.test(readFileSync(told, 'utf8'))), existsSync(told) ? readFileSync(told, 'utf8') : 'nothing')
  check('and the app goes on', (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1)
} finally {
  await app.close()
  await sleep(1000)
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
