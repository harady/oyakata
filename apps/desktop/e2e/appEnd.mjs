// Says how the app under test ended when it ended by itself. run-all.mjs loads this before each check
// (`--import`). A check whose app crashed knows only that the page has gone; what the app said last,
// and the number it ended with, are lost with it. Here they are written into the check's output.
//
// An app that was closed, or ended by the check on purpose, is not spoken of.

import { _electron } from 'playwright-core'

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
  return app
}
