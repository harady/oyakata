// Sessions cut off mid-turn when the app last went away are asked to go on as they resume, one at a
// time: the one the person sees first, the next a while after, and only while the computer has room
// (memory free, processors not busy), so that agents taking up their work together do not freeze it.
// The computer's room is given by a file the check changes as it goes (OYAKATA_TEST_SYSTEM_ROOM).
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('go-on-')
const roomFile = join(userData, 'room.json')
const room = (busy) => writeFileSync(roomFile, JSON.stringify({ freeMB: 20_000, totalMB: 60_000, busy }))
room(0.1)
// The least time between two asked (GO_ON_GAP_MS in packages/core/src/goOn.ts).
const GAP_MS = 30_000
const sessions = [
  // In front, slow to get ready: the other is ready first, but this one goes first.
  { id: 's-front', title: 'Front', cwd: join(userData, 'front'), conversation: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', readyAfter: 4000 },
  { id: 's-behind', title: 'Behind', cwd: join(userData, 'behind'), conversation: '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a', readyAfter: 0 },
]
for (const { cwd } of sessions) mkdirSync(cwd)
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, String.raw`
import { appendFileSync, writeFileSync } from 'node:fs'

const [kind, ...args] = process.argv.slice(2)
appendFileSync('runs', process.argv.slice(2).join(' ') + '\n')
process.on('exit', (code) => appendFileSync('runs', 'exit ' + code + '\n'))
if (args.includes('--version')) {
  console.log('2.1.334 (Claude Code)')
  process.exit(0)
}
if (kind !== 'claude') {
  process.stdin.resume()
} else {
  const rule = '─'.repeat(process.stdout.columns || 80)
  const draw = () => process.stdout.write('\x1b[2J\x1b[H\x1b[?2004hReceiver ready\r\n' + rule + '\r\n❯ \r\n' + rule + '\r\n  [model]\r\n')
  setTimeout(draw, process.cwd().endsWith('front') ? 4000 : 0)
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
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb-front',
  workbenches: [
    { id: 'wb-front', name: 'Front bench', layout: { kind: 'pane', id: 'p-front', sessionId: 's-front' } },
    { id: 'wb-behind', name: 'Behind bench', layout: { kind: 'pane', id: 'p-behind', sessionId: 's-behind' } },
  ],
  sessions: sessions.map(({ id, title, cwd, conversation }, i) => ({ id, title, cwd, vendor: 'claude', createdAt: i + 1, view: 'terminal', vendorSessionId: conversation })),
  settings: { shell: "node '" + script + "' shell", commands: { claude: "node '" + script + "' claude" } },
}))
// Both were at work when the app last went.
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
// When each was asked to go on (0 while not).
const askedAt = ({ cwd }) => {
  const file = join(cwd, 'submitted')
  const line = existsSync(file) ? readFileSync(file, 'utf8').split('\n').find((l) => l.includes('Please continue')) : undefined
  return line ? Number(line.split(' ')[0]) : 0
}

try {
  const page = await app.firstWindow()
  const [front, behind] = sessions
  const panes = () => page.evaluate(() => [...document.querySelectorAll('.pane .xterm-rows')].map((r) => r.textContent).join('\n----\n'))
  const runs = ({ cwd }) => (existsSync(join(cwd, 'runs')) ? readFileSync(join(cwd, 'runs'), 'utf8') : '')
  assert(await until(() => askedAt(front) > 0, 30_000), `the session in front should be asked to go on: ${runs(front)} ${await panes()}`)
  assert(!askedAt(behind) || askedAt(behind) > askedAt(front), 'the one behind, ready first, should not be asked before the one in front')
  console.log('The session in front was asked to go on first.')
  // No room on the computer now: the one behind waits past the gap.
  room(0.99)
  await new Promise((done) => setTimeout(done, Math.max(0, askedAt(front) + GAP_MS + 5000 - Date.now())))
  assert.equal(askedAt(behind), 0, 'the one behind should wait while the computer has no room')
  // Room again: it is asked.
  room(0.1)
  assert(await until(() => askedAt(behind) > 0, 15_000), 'the one behind should be asked once the computer has room')
  assert(askedAt(behind) - askedAt(front) >= GAP_MS, `the two should be asked a while apart (${askedAt(behind) - askedAt(front)} ms)`)
  console.log(`The one behind was asked ${Math.round((askedAt(behind) - askedAt(front)) / 1000)} s later, once the computer had room.`)
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}
