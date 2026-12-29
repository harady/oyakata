// End-to-end check of a session host that goes by itself again while sessions cut off before still wait
// for their turn to be asked to go on (they are asked a while apart, see main/goOnTurns.ts): each is
// asked once it runs again, once, and one asked already is not. Likewise one whose agent ends while it waits
// and that is started again by hand, one started again as it waits (its effort changed), and one started by hand in another window
// than the one that was told.
//
//   pnpm build && node e2e/host-stopped-again.e2e.mjs
//
// Runs hidden like layout.e2e.mjs, with a stand-in for Claude Code.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { claudeThatWaits, endHost } from './claudeThatWaits.mjs'
import { advanceMainTime } from './testClock.mjs'
import { closeApp, giveCue, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const data = tempFolder()
for (const dir of ['work', 'claude-home']) mkdirSync(join(data, dir))
writeFileSync(join(data, 'stand-in.mjs'), claudeThatWaits)
// The least time between two asked (GO_ON_GAP_MS in packages/core/src/goOn.ts).
const GAP_MS = 30_000

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await Promise.resolve().then(test).catch(() => false)) return true
  return false
}
const read = (name) => (existsSync(join(data, name)) ? readFileSync(join(data, name), 'utf8') : '')

const chat = { view: 'chat', chatOnly: true }
// The one in a terminal has a conversation from before, which it is started with: one with none is asked nothing.
const BEFORE = '11111111-2222-4333-8444-555555555555'
mkdirSync(join(data, 'claude-home', 'projects', 'e2e-project'), { recursive: true })
writeFileSync(join(data, 'claude-home', 'projects', 'e2e-project', `${BEFORE}.jsonl`), `${JSON.stringify({ sessionId: BEFORE, timestamp: new Date().toISOString(), type: 'user', uuid: 'before', parentUuid: null, message: { role: 'user', content: [{ type: 'text', text: 'Hello' }] } })}\n`)
const SESSIONS = [{ id: 's_one', title: 'One', ...chat }, { id: 's_two', title: 'Two', ...chat }, { id: 's_term', title: 'In a terminal', vendorSessionId: BEFORE, lastActiveAt: 1 }, { id: 's_behind', title: 'Behind', ...chat }]
const ids = SESSIONS.map((s) => s.id)
const SHOWN = ids.slice(0, 3)
const pane = (sessionId) => ({ kind: 'pane', id: `p_${sessionId}`, sessionId })
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: SESSIONS.map((s, i) => ({ vendor: 'claude', cwd: join(data, 'work'), createdAt: i + 1, ...s })),
  workbenches: [
    { id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.34, 0.33, 0.33], children: SHOWN.map(pane) } },
    { id: 'wb_behind', name: 'Behind', layout: pane('s_behind') },
  ],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node '${join(data, 'stand-in.mjs')}'` } },
}))

const starts = (id) => read(`${id}.starts`).split('\n').filter(Boolean).length
const told = (id) => read(`${id}.got`).split('while you were working').length - 1
const each = (of) => ids.map(of).join()
const working = () => JSON.parse(read('working-sessions.json') || '[]')

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [...rootArgs, appDir],
  env: { ...process.env, OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', CLAUDE_CONFIG_DIR: join(data, 'claude-home') },
})
try {
  const page = await app.firstWindow()
  const line = page.locator('.host-stopped')
  const stopped = (n) => until(async () => (await line.locator('span').innerText()) === `${n} sessions stopped.`)
  const resumeAll = () => line.getByRole('button', { name: 'Resume all' }).click()
  const restart = (id, at = page) => at.locator(`.pane[data-pane-id="p_${id}"]`).getByRole('button', { name: 'Restart', exact: true }).first().click()
  const cutOff = async (which) => {
    for (const id of which) giveCue(join(data, `${id}.cue`), 'wait for it')
    check(`in the middle of a turn: ${which}`, await until(() => which.every((id) => working().includes(id))), read('working-sessions.json'))
    await endHost(data)
    check('the host ended, and all with it', await stopped(ids.length), await line.allInnerTexts().then(String))
  }
  /** Has the next one's turn come, as after the time between two. */
  const nextTurn = () => advanceMainTime(app, GAP_MS)
  check('the sessions run', await until(() => each(starts) === '1,1,1,1', 60_000), each(starts))

  await cutOff(ids)
  await resumeAll()
  check('one is asked to go on, the others wait', await until(() => each(starts) === '2,2,2,2' && ids.reduce((sum, id) => sum + told(id), 0) === 1, 60_000), `${each(starts)} ${each(told)}`)
  const asked = ids.find((id) => told(id) === 1)
  await until(() => read(`${asked}.done`).includes('while you were working'))
  await sleep(1500)
  await endHost(data)
  check('gone again while they wait, all are on the line', await stopped(ids.length))
  // As long as a person takes to press it: what waited in the page has seen them end.
  await sleep(2500)
  await resumeAll()
  check('all start again', await until(() => each(starts) === '3,3,3,3', 60_000), each(starts))
  for (let i = 0; i < ids.length; i++) {
    await sleep(4000)
    await nextTurn()
  }
  check('those that waited are asked to go on', await until(() => ids.every((id) => told(id) >= 1)), each(told))
  await nextTurn()
  await sleep(4000)
  check('each once, with the one asked before', each(told) === '1,1,1,1', each(told))

  // Its agent ends while it waits, and it is started again by hand.
  await cutOff(SHOWN)
  await resumeAll()
  check('one of three is asked', await until(() => each(starts) === '4,4,4,4' && SHOWN.filter((id) => told(id) === 2).length === 1, 60_000), `${each(starts)} ${each(told)}`)
  // At once, and as long after as above: one of them in a chat at least.
  const waits = SHOWN.filter((id) => told(id) === 1)
  for (const [i, id] of waits.entries()) {
    writeFileSync(join(data, `${id}.quit`), '')
    if (i) await sleep(2500)
    await restart(id)
    check(`${id} ended as it waited, and is started by hand`, await until(() => starts(id) === 5), each(starts))
  }
  for (let i = 0; i < 4; i++) {
    await sleep(4000)
    await nextTurn()
  }
  await sleep(4000)
  check('each is asked, once', each(told) === '2,2,2,1', each(told))

  // A chat that waits is started again as it runs, for an option Claude Code takes only as it starts.
  await cutOff(SHOWN)
  await resumeAll()
  const all = () => each(starts).split(',').map(Number)
  check('one of three is asked again', await until(() => SHOWN.filter((id) => told(id) === 3).length === 1, 60_000), `${each(starts)} ${each(told)}`)
  const waiting = ['s_one', 's_two'].find((id) => told(id) === 2)
  const before = all()
  const its = page.locator(`.pane[data-pane-id="p_${waiting}"]`)
  await its.locator('.model-chip').click()
  await page.locator('.options-menu[aria-label="Model and effort"] .menu-item', { hasText: 'Effort' }).click()
  await page.locator('.options-menu.submenu[aria-label="Effort"]').getByRole('menuitemradio', { name: 'low' }).click()
  check(`${waiting} is started again as it waits`, await until(() => all().join() === before.map((n, i) => n + (ids[i] === waiting ? 1 : 0)).join()), each(starts))
  for (let i = 0; i < 4; i++) {
    await sleep(4000)
    await nextTurn()
  }
  await sleep(4000)
  check('each is asked, once again', each(told) === '3,3,3,1', each(told))

  // The first window looks after the one behind, and is told of its end. A second one that shows it starts it as it
  // opens; ended again, it is started there by hand.
  await cutOff(['s_behind'])
  const opened = app.waitForEvent('window')
  await page.evaluate(() => window.oyakata.openWindow('wb_behind'))
  const second = await opened
  await nextTurn()
  check('a second window opens with it, and it is asked', await until(() => told('s_behind') === 2), `${each(starts)} ${each(told)}`)
  await until(() => read('s_behind.done').split('while you were working').length === 3)
  await sleep(1500)
  await cutOff(['s_behind'])
  await nextTurn()
  await restart('s_behind', second)
  check('started there by hand, it is asked too', await until(() => told('s_behind') === 3), `${each(starts)} ${each(told)}`)
  await nextTurn()
  await sleep(4000)
  check('and once', each(told) === '3,3,3,3', each(told))

  // All are at rest: started again, none has anything to go on with.
  const resting = all()
  await resumeAll()
  check('at rest, the others come back', await until(() => SHOWN.every((id) => starts(id) > resting[ids.indexOf(id)])), each(starts))
  await nextTurn()
  await sleep(6000)
  check('and are asked nothing', each(told) === '3,3,3,3', each(told))
} finally {
  await closeApp(app)
}
if (failed) {
  console.error(`${failed} failed`)
  process.exit(1)
}
