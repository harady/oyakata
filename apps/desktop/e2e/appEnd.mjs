// Says how the app under test ended when it ended by itself. run-all.mjs loads this before each check
// (`--import`). A check whose app crashed knows only that the page has gone; what the app said last,
// and the number it ended with, are lost with it. Here they are written into the check's output.
//
// An app that was closed, or ended by the check on purpose, is not spoken of.
//
// It also keeps `firstWindow` to a window of the app. On a new data folder the app reads what an
// earlier version kept through a page nobody sees (src/main/pageStorage.ts), gone a moment later.
// Playwright counts it as a window, and now and then it came first: the check then failed on a
// closed page, with the app running on.

//
// And it hands run-all.mjs what a check says it did not look at: a line that starts with `skipped: ` (the
// whole check) or `skipped in part: `. Such a check passes, and must not read as if it had looked at all of it.

import { appendFileSync } from 'node:fs'
import { _electron } from 'playwright-core'

const skips = process.env.OYAKATA_E2E_SKIPPED
if (skips) {
  const log = console.log
  console.log = (...args) => {
    if (typeof args[0] === 'string' && /^skipped(?: in part)?: /.test(args[0])) appendFileSync(skips, args[0].split('\n')[0] + '\n')
    log(...args)
  }
}

/** Whether a program that ended so crashed: it gave up (134, as Node ends then), Windows ended it (0xC0000005 and the like), or a signal of its own did. */
const crashed = (code, signal) => code === 134 || (code ?? 0) >= 0x80000000 || ['SIGABRT', 'SIGILL', 'SIGSEGV', 'SIGBUS', 'SIGTRAP'].includes(signal)

const launch = _electron.launch
_electron.launch = async function (...args) {
  const app = await launch.apply(this, args)
  const main = app.process()
  let said = ''
  for (const stream of [main.stdout, main.stderr]) stream?.on('data', (data) => (said = (said + data).slice(-4000)))
  main.once('exit', (code, signal) => {
    if (crashed(code, signal)) console.log(`The app crashed (${signal ?? (code > 255 ? `0x${code.toString(16).toUpperCase()}` : code)}). The last it said:\n${said.trim() || '(nothing)'}`)
  })
  const watch = (page) => page.on('crash', () => console.log(`A page of the app crashed: ${page.url().slice(0, 120)}`))
  app.windows().forEach(watch)
  app.on('window', watch)
  const ofApp = (page) => !page.url().endsWith('/renderer/previous.html')
  app.firstWindow = async (options) => app.windows().find(ofApp) ?? app.waitForEvent('window', { ...options, predicate: ofApp })
  return app
}
