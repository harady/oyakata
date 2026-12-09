// The sessions of the workbenches not shown start in turn when the app opens (and when every
// session starts again on a session host an update replaced): one agent at a time, a while apart,
// and only while the computer has room, so that dozens of agents loading together do not hold it
// up. The one shown starts at once, and a shell does not wait. The computer's room is given by a
// file the check changes as it goes (OYAKATA_TEST_SYSTEM_ROOM); the longest wait for room is held
// to in packages/core/src/goOn.test.ts.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('start-turn-')
const roomFile = join(userData, 'room.json')
const room = (busy) => writeFileSync(roomFile, JSON.stringify({ freeMB: 20_000, totalMB: 60_000, busy }))
// No room on the computer when the app opens.
room(0.99)
// The least time between two agents started in turn (START_GAP_MS in packages/core/src/goOn.ts).
const GAP_MS = 2000
const session = (id, vendor = 'claude') => ({ id, title: id, cwd: join(userData, id), vendor })
const front = session('front')
const behind = ['one', 'two', 'three'].map((id) => session(id))
const shell = session('shell', 'shell')
const sessions = [front, ...behind, shell]
for (const { cwd } of sessions) mkdirSync(cwd)
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, String.raw`
import { appendFileSync } from 'node:fs'

const [kind, ...args] = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('2.1.334 (Claude Code)')
  process.exit(0)
}
appendFileSync('runs', Date.now() + ' ' + kind + '\n')
process.stdout.write(kind + ' ready\r\n')
process.stdin.resume()
`)
const pane = (id) => ({ kind: 'pane', id: 'p-' + id, sessionId: id })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb-front',
  workbenches: [
    { id: 'wb-front', name: 'Front', layout: pane('front') },
    { id: 'wb-behind', name: 'Behind', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1, 1, 1], children: [...behind, shell].map(({ id }) => pane(id)) } },
  ],
  sessions: sessions.map(({ id, title, cwd, vendor }, i) => ({ id, title, cwd, vendor, createdAt: i + 1, view: 'terminal' })),
  settings: { commands: { claude: "node '" + script + "' claude" } },
}))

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
const started = ({ cwd }) => existsSync(join(cwd, 'runs'))
const startsFile = `${roomFile}.starts`
const granted = () => (existsSync(startsFile) ? readFileSync(startsFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [])

try {
  const page = await app.firstWindow()
  // The one shown starts at once, and the shell behind (the computer's own) does not wait for room.
  assert(await until(() => started(front)), 'the session shown should start at once')
  const shellStatus = () => page.locator('.sidebar .session', { hasText: shell.title }).first().locator('.status').getAttribute('title').catch(() => null)
  assert(await until(async () => !['Not started', null].includes(await shellStatus())), `the shell no window shows should start without waiting for room (${await shellStatus()})`)
  // The agents behind wait while the computer has no room.
  await new Promise((done) => setTimeout(done, 5000))
  const early = behind.filter(started).map(({ id }) => id)
  assert.deepEqual(early, [], `no agent behind should start while the computer has no room (${early})`)
  assert(!granted().some(({ sessionId }) => sessionId === front.id), 'the one shown should not take a turn')
  // Room again: they start one at a time, a while apart.
  room(0.1)
  assert(await until(() => behind.every(started), 20_000), `every agent behind should start once there is room (${behind.filter(started).map(({ id }) => id)})`)
  const turns = granted().filter(({ sessionId }) => behind.some(({ id }) => id === sessionId))
  assert.equal(turns.length, behind.length, `each agent behind should be given one turn (${JSON.stringify(granted())})`)
  const gaps = turns.slice(1).map((t, i) => t.at - turns[i].at)
  assert(gaps.every((g) => g >= GAP_MS), `the agents should start a while apart (${gaps} ms)`)
  console.log(`The agents behind started once there was room, ${gaps.map((g) => `${(g / 1000).toFixed(1)} s`).join(', ')} apart; the one shown and the shell started at once.`)
} finally {
  await app.close().catch(() => {})
}
