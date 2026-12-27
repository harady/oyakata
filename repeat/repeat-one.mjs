// Opens and closes terminals as the unit test does. `first`: one, closed, and closed again once it has
// ended. `second`: one closed once, then two at a time, one ending by itself as the other starts.
import { createRequire } from 'node:module'
const pty = createRequire(import.meta.url)('node-pty')
const start = (line) => {
  const term = pty.spawn(process.env.ComSpec || 'cmd.exe', line, { cols: 80, rows: 24 })
  let said = ''
  let told
  const wrote = new Promise((done) => (told = done))
  term.onData((d) => { said += d; if (said.includes('Windows') || said.includes('the other')) told() })
  return { term, wrote, exit: new Promise((done) => term.onExit(() => done())) }
}
const step = (s) => process.stdout.write(`${s} `)
const one = start('/d /k ver')
await one.wrote; step('wrote')
one.term.kill(); step('closed')
await one.exit; step('ended')
if (process.argv[2] === 'first') { one.term.kill(); step('closed-again') }
else {
  const a = start('/d /c echo the other'); step('second')
  const b = start('/d /c echo the other'); step('third')
  await Promise.all([a.exit, b.exit]); step('both-ended')
}
await new Promise((r) => setTimeout(r, 150)); step('done')
process.exit(0)
