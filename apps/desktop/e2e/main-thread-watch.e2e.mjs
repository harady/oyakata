// The main process held up tells the app's log: one piece of work of a second or more, and many
// small ones keeping it busy for ten seconds (as a page asking for the same thing over and over).
//
//   pnpm build && node e2e/main-thread-watch.e2e.mjs
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('main-thread-watch-')
writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2, chosenPermissions: true, sessions: [], workbenches: [] }))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '',
} })
const log = join(userData, 'logs', 'main.log')
const lines = (pattern) => (existsSync(log) ? readFileSync(log, 'utf8') : '').split('\n').filter((l) => pattern.test(l))
const until = async (fn, timeout) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((done) => setTimeout(done, 250))) if (fn()) return true
  return false
}

try {
  await app.firstWindow()
  await new Promise((done) => setTimeout(done, 3_000))
  assert.deepEqual(lines(/main process/), [], 'nothing told while it starts and idles')
  // One piece of work of 1.5 s.
  await app.evaluate(() => {
    const end = Date.now() + 1500
    while (Date.now() < end);
  })
  assert(await until(() => lines(/held up/).length > 0, 5_000), 'held up is told')
  assert.match(lines(/held up/)[0], / warn The main process was held up for 1\.\d s$/)
  // Many small pieces, one after another, for 14 s.
  await app.evaluate(() => new Promise((done) => {
    const end = Date.now() + 14_000
    const piece = () => {
      const until = Date.now() + 5
      while (Date.now() < until);
      if (Date.now() < end) setImmediate(piece)
      else done()
    }
    piece()
  }))
  assert(await until(() => lines(/no longer busy/).length > 0, 6_000), 'its end is told')
  const busy = lines(/has been busy/)
  assert.equal(busy.length, 1, busy.join('\n'))
  assert.match(busy[0], / warn The main process has been busy for 1\d s \(\d+% of a core lately\); its windows answer slowly$/)
  console.log('The main process held up and kept busy told the log.')
} finally {
  await app.close().catch(() => {})
}
