// End-to-end check that a session host that does not start leaves in the app's own log how it went
// and how far it came, with no path in it, and that a terminal runs all the same. Drives a build of
// the app with Playwright, hidden like layout.e2e.mjs; the host is a stand-in that ends at once.
//
//   pnpm build && pnpm e2e host-not-started

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failed++
}

for (const [how, code, expected] of [
  ['ends before it listens', 'process.exit(3)', /^.*The session host did not start: it ended \(3\) after \d+\.\d s; it never said it listens$/],
  ['says it listens, and does not', "process.stdout.write('ready\\n'); setTimeout(() => {}, 60_000)", /^.*The session host did not start: it did not answer after \d+\.\d s; it said it listens after \d+\.\d s$/],
]) {
  const userData = tempFolder()
  const work = join(userData, 'work')
  mkdirSync(work)
  const script = join(userData, 'stand-in-host.cjs')
  writeFileSync(script, code)
  writeFileSync(
    join(userData, 'state.json'),
    JSON.stringify({ version: 2, chosenPermissions: true, sessions: [{ id: 's1', vendor: 'shell', cwd: work, title: 'One', createdAt: 1 }], workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's1' } }], activeWorkbenchId: 'wb', settings: {} }),
  )
  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_HOST_SCRIPT: script },
  })
  try {
    const page = await app.firstWindow()
    const drawn = await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.trim(), null, { timeout: 60_000 }).then(() => true, () => false)
    check(`${how}: the terminal runs all the same`, drawn)
    const log = join(userData, 'logs', 'main.log')
    const lines = (existsSync(log) ? readFileSync(log, 'utf8') : '').split(/\r?\n/).filter((l) => l.includes('The session host did not start'))
    // Once from its copy, and once from the app's own files.
    check(`${how}: the log says how it went, each time`, lines.length === 2 && lines.every((l) => expected.test(l)), lines.join(' | '))
    check(`${how}: with no path in it`, lines.length > 0 && !lines.some((l) => /[\\/]|stand-in/.test(l.slice(l.indexOf('The session host')))))
  } finally {
    await app.close().catch(() => {})
  }
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
