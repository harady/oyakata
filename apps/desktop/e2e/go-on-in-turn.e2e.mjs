// Sessions cut off mid-turn when the app last went away are asked to go on as they resume, one at a
// time across every window: one a window shows first, the next a while after the one before, and
// only while the computer has room (memory free, processors not busy), or once one has waited long
// enough for it, so that agents taking up
// their work together do not freeze it. Two windows are restored, each showing a workbench, and a
// third workbench no window shows. One shown waits on a choice of its own: it holds none back. The
// computer's room is given by a file the check changes as it goes (OYAKATA_TEST_SYSTEM_ROOM).
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { advanceMainTime } from './testClock.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('go-on-')
const roomFile = join(userData, 'room.json')
const room = (busy) => writeFileSync(roomFile, JSON.stringify({ freeMB: 20_000, totalMB: 60_000, busy }))
room(0.1)
// The least time between two asked (GO_ON_GAP_MS in packages/core/src/goOn.ts).
const GAP_MS = 30_000
// The longest a session waits for room (GO_ON_ROOM_WAIT_MAX_MS in the same file).
const ROOM_WAIT_MAX_MS = 3 * 60_000
const session = (id, title, conversation) => ({ id, title, cwd: join(userData, id), conversation })
const sessions = [
  // Shown in the first window, waiting on a choice of its own (as Claude Code's choice of model).
  session('picking', 'Picking', '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'),
  // Shown in the second window, ready at once.
  session('other', 'Other', '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f'),
  // Side by side in a workbench no window shows, ready a moment later.
  session('behind', 'Behind', '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a'),
  session('beside', 'Beside', '7f6e5d4c-3b2a-4190-8f7e-6d5c4b3a2918'),
]
for (const { cwd } of sessions) mkdirSync(cwd)
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, String.raw`
import { appendFileSync } from 'node:fs'

const [kind, ...args] = process.argv.slice(2)
appendFileSync('runs', process.argv.slice(2).join(' ') + '\n')
if (args.includes('--version')) {
  console.log('2.1.334 (Claude Code)')
  process.exit(0)
}
if (kind !== 'claude') {
  process.stdin.resume()
} else {
  const rule = '─'.repeat(process.stdout.columns || 80)
  const draw = () => process.stdout.write('\x1b[2J\x1b[H\x1b[?2004hReceiver ready\r\n' + rule + '\r\n❯ \r\n' + rule + '\r\n  [model]\r\n')
  if (process.cwd().endsWith('picking')) {
    process.stdout.write('\x1b[2J\x1b[H Select model\r\n\r\n ❯ 1. Default\r\n   2. Opus\r\n\r\n Enter to select · Esc to cancel\r\n')
  } else {
    setTimeout(draw, process.cwd().endsWith('other') ? 0 : 4000)
  }
  process.stdin.setRawMode?.(true)
  let input = ''
  process.stdin.on('data', (chunk) => {
    // What is typed or pasted (with or without the paste's marks), taken on Enter.
    input += chunk.toString().replace(/\x1b\[20[01]~/g, '')
    const end = input.indexOf('\r')
    if (end < 0) return
    const text = input.slice(0, end)
    input = input.slice(end + 1)
    if (text) appendFileSync('submitted', Date.now() + ' ' + text + '\n')
  })
}
`)
const pane = (id) => ({ kind: 'pane', id: 'p-' + id, sessionId: id })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb-front',
  workbenches: [
    { id: 'wb-front', name: 'Front', layout: pane('picking') },
    { id: 'wb-other', name: 'Other', layout: pane('other') },
    { id: 'wb-behind', name: 'Behind', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1], children: [pane('behind'), pane('beside')] } },
  ],
  sessions: sessions.map(({ id, title, cwd, conversation }, i) => ({ id, title, cwd, vendor: 'claude', createdAt: i + 1, view: 'terminal', vendorSessionId: conversation })),
  settings: { shell: "node '" + script + "' shell", commands: { claude: "node '" + script + "' claude" } },
}))
// Two windows open when the app last went, each showing a workbench.
writeFileSync(join(userData, 'window.json'), JSON.stringify({ windows: [
  { x: 100, y: 100, width: 900, height: 600, workbenchId: 'wb-front' },
  { x: 200, y: 150, width: 900, height: 600, workbenchId: 'wb-other' },
] }))
// All were at work when the app last went.
writeFileSync(join(userData, 'working-sessions.json'), JSON.stringify(sessions.map(({ id }) => id)))

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
  OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: join(userData, 'fake-config'),
  OYAKATA_TEST_SYSTEM_ROOM: roomFile,
} })
const until = async (fn, timeout = 15_000) => {
  const end = Date.now() + timeout
  do {
    if (await fn()) return true
    await new Promise((done) => setTimeout(done, 100))
  } while (Date.now() < end)
  return false
}
// When each was asked to go on, each time.
const asked = ({ cwd }) => {
  const file = join(cwd, 'submitted')
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('Please continue')).map((l) => Number(l.split(' ')[0])) : []
}
const askedAt = (s) => asked(s)[0] ?? 0
const grantedAt = ({ id }) => {
  const turns = readFileSync(`${roomFile}.turns`, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  return turns.find((turn) => turn.sessionId === id)?.at ?? 0
}
const runs = ({ cwd }) => (existsSync(join(cwd, 'runs')) ? readFileSync(join(cwd, 'runs'), 'utf8') : '')

try {
  await app.firstWindow()
  const [picking, other, behind, beside] = sessions
  assert(await until(() => app.windows().length === 2, 20_000), `two windows should be restored (${app.windows().length})`)
  // The one shown in the second window, ready first, goes first.
  assert(await until(() => askedAt(other) > 0, 30_000), `the session shown in the second window should be asked to go on: ${runs(other)}`)
  assert(!askedAt(behind) && !askedAt(beside), 'nothing else should be asked with it')
  assert(await until(() => runs(behind) && runs(beside)), 'both hidden sessions have started')
  // Hold the clock one millisecond short of the gap. Wait for actual requests from
  // both hidden sessions, including a retry after the first one refreshes the room.
  await app.evaluate(({ ipcMain }, at) => {
    Date.now = () => at
    const turn = ipcMain._invokeHandlers.get('go-on:turn')
    const attempts = globalThis.attempts = new Map()
    ipcMain.removeHandler('go-on:turn')
    ipcMain.handle('go-on:turn', (event, id, ...args) => {
      attempts.set(id, (attempts.get(id) ?? 0) + 1)
      return turn(event, id, ...args)
    })
  }, grantedAt(other) + GAP_MS - 1)
  const retried = (ids) => app.evaluate((_, ids) => ids.every((id) => globalThis.attempts.get(id) >= 2), ids)
  assert(await until(() => retried([behind.id, beside.id])), 'both hidden sessions are ready and waiting')
  assert(!grantedAt(behind) && !grantedAt(beside), 'neither gets a turn just before the gap')
  await advanceMainTime(app, 1)
  // One of the two no window shows, ready since, goes next: not held back by the one shown waiting
  // on a choice, and not before a while after the other window's (the windows share the turns).
  const firstBehind = () => [behind, beside].find((s) => askedAt(s) > 0)
  assert(await until(() => firstBehind(), GAP_MS + 15_000), `one no window shows should be asked next: ${runs(behind)} ${runs(beside)}`)
  const next = firstBehind()
  const last = next === behind ? beside : behind
  const elapsed = grantedAt(next) - grantedAt(other)
  assert(grantedAt(other) > 0 && elapsed >= GAP_MS, `the two windows' turns should be granted a while apart (${elapsed} ms)`)
  console.log(`Sessions of the two windows were granted turns ${Math.round(elapsed / 1000)} s apart, the one waiting on a choice holding none back.`)
  // No room on the computer now: the last waits past the gap.
  room(0.99)
  await advanceMainTime(app, GAP_MS)
  await app.evaluate(() => globalThis.attempts.clear())
  assert(await until(() => retried([last.id])), 'the last keeps asking with no room')
  assert.equal(grantedAt(last), 0, 'the last should get no turn while the computer has no room')
  assert.equal(askedAt(last), 0, 'the last should wait while the computer has no room')
  // Still no room, but it has waited as long as one may for it (ROOM_WAIT_MAX_MS in
  // packages/core/src/goOn.ts): it is asked all the same.
  await advanceMainTime(app, ROOM_WAIT_MAX_MS)
  assert(await until(() => askedAt(last) > 0, 15_000), 'the last should be asked once it has waited long enough for room')
  const lastGap = grantedAt(last) - grantedAt(next)
  assert(lastGap >= GAP_MS, `the two turns should be granted a while apart (${lastGap} ms on the test clock)`)
  console.log(`The last turn was granted ${Math.round(lastGap / 1000)} s later on the test clock, with the computer still busy, once it had waited long enough.`)
  for (const s of [other, behind, beside]) assert.equal(asked(s).length, 1, `${s.title} should be asked once`)
  assert.equal(asked(picking).length, 0, 'the one waiting on a choice is not asked over it')
} finally {
  // Its folder goes when it ends (see testData.mjs), as far as it can: removed here, a file still
  // held would fail the check, and over the error it failed with, if any.
  await app.close().catch(() => {})
}
