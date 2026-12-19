// The main process held up tells the app's log: one long piece of work, and many small ones keeping
// it busy for ten seconds (as a page asking for the same thing over and over).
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
  // One piece of work of 3.2 s: looked at every 2 s, it ends a second or more past a look's due
  // time wherever it begins (a shorter one is told only when it ends late enough).
  await app.evaluate(() => {
    const end = Date.now() + 3200
    while (Date.now() < end);
  })
  assert(await until(() => lines(/held up/).length > 0, 5_000), 'held up is told')
  const [held] = lines(/held up/)
  assert.match(held, / warn The main process was held up for \d+(\.\d)? s; its own CPU meanwhile \d+% of a core; the computer just after: \d+ of \d+ MB free, processors \d+% busy$/)
  const late = Number(/held up for ([\d.]+) s/.exec(held)[1])
  assert(late >= 1 && late <= 3.3, held)
  // Many small pieces, one after another, for 6 s, while the main process's wall clock runs five
  // times as fast: its looks, 2 s apart, then see 10 s of clock each, so ten seconds of being busy
  // are told after two of them (a little over 20 s, when the look that told the hold also counts as busy). (The looks are timed by the process's own timers and by CPU time,
  // which keep their pace.) A thread of the process works alongside, as its CPU time is what is
  // read: on a computer busy with other things (other checks running at a low priority), the
  // pieces alone may get less than the share that counts as busy.
  await app.evaluate(() => new Promise((done) => {
    const { Worker } = process.getBuiltinModule('node:worker_threads')
    new Worker('const end = Date.now() + 6000; while (Date.now() < end);', { eval: true }).unref()
    const realNow = Date.now
    const began = realNow()
    Date.now = () => began + (realNow() - began) * 5
    const end = realNow() + 6_000
    const piece = () => {
      const until = realNow() + 5
      while (realNow() < until);
      if (realNow() < end) setImmediate(piece)
      else done()
    }
    piece()
  }))
  const told = () => lines(/main process/).join('\n')
  assert(await until(() => lines(/no longer busy/).length > 0, 6_000), 'its end is told:\n' + told())
  const busy = lines(/has been busy/)
  assert.equal(busy.length, 1, told())
  assert.match(busy[0], / warn The main process has been busy for (1\d|2[0-4])(\.\d)? s \(\d+% of a core lately\); its windows answer slowly$/)
  console.log('The main process held up and kept busy told the log.')
} finally {
  await app.close().catch(() => {})
}
