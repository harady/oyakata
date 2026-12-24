// Sessions cut off mid-turn are asked to go on one at a time, a while apart, so some still wait when
// the app goes away again soon after, as for an update installed just after the computer restarted.
// They are asked once the app is back: those that ran on in the session host meanwhile, and those
// that have to be resumed. The one asked before is not asked again. One with a message on its way as it
// comes back gets that message, not the words to go on in its place; one at rest is never kept as waiting. Turned off in the settings, none is asked: neither those waiting
// for their turn then, nor any after a later restart; their sessions are marked unread. One whose turn
// was over, and that waited for work it left in the background, is told in its turn that this stopped,
// unless it gets to work before that. Likewise one cut off mid-turn that gets to work while it waits, as
// when someone types in its terminal, is not asked any more.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { advanceMainTime } from './testClock.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
// The least time between two asked (GO_ON_GAP_MS in packages/core/src/goOn.ts).
const GAP_MS = 30_000
const until = async (fn, timeout = 30_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((done) => setTimeout(done, 100))) if (await fn()) return true
  return false
}

for (const how of ['runs on', 'resumed', 'turned off', 'background', 'at work']) {
  const runsOn = how === 'runs on'
  const userData = tempFolder('go-on-again-')
  const roomFile = join(userData, 'room.json')
  const room = (busy) => writeFileSync(roomFile, JSON.stringify({ freeMB: 20_000, totalMB: 60_000, busy }))
  // No room at first: the one shown is ready, and waits for its turn, before any other is started.
  room(1)
  const session = (id, conversation, more = {}) => ({ id, title: id, cwd: join(userData, id), vendor: 'claude', view: 'terminal', vendorSessionId: conversation, lastActiveAt: 1, ...more })
  const sessions = [
    session('shown', '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'),
    session('terminal', '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f'),
    session('chat', '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a', { view: 'chat', chatOnly: true }),
    // Given a message as the app comes back the second time.
    session('told', '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e'),
    // At rest when the app went away.
    session('resting', '7f6e5d4c-3b2a-4190-8f7e-6d5c4b3a2918'),
  ]
  for (const { cwd } of sessions) mkdirSync(cwd)
  const script = join(userData, 'stand-in.mjs')
  writeFileSync(script, String.raw`
import { appendFileSync } from 'node:fs'

const [kind, ...args] = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('2.1.334 (Claude Code)')
  process.exit(0)
}
process.stdin.resume()
if (kind === 'claude' && !args.includes('auth')) {
  appendFileSync('runs', 'run\n')
  let input = ''
  if (args.includes('-p')) {
    process.stdin.on('data', (chunk) => {
      input += chunk
      const lines = input.split('\n')
      input = lines.pop()
      for (const line of lines) if (JSON.parse(line).type === 'user') appendFileSync('submitted', line + '\n')
    })
  } else {
    const rule = '─'.repeat(process.stdout.columns || 80)
    process.stdout.write('\x1b[2J\x1b[H\x1b[?2004hReceiver ready\r\n' + rule + '\r\n❯ \r\n' + rule + '\r\n  [model]\r\n')
    process.stdin.setRawMode?.(true)
    process.stdin.on('data', (chunk) => {
      input += chunk.toString().replace(/\x1b\[20[01]~/g, '')
      const end = input.indexOf('\r')
      if (end < 0) return
      if (end) appendFileSync('submitted', input.slice(0, end) + '\n')
      input = input.slice(end + 1)
    })
  }
}
`)
  const pane = (id) => ({ kind: 'pane', id: 'p-' + id, sessionId: id })
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2, chosenPermissions: true, activeWorkbenchId: 'wb-front',
    workbenches: [
      { id: 'wb-front', name: 'Front', layout: pane('shown') },
      { id: 'wb-behind', name: 'Behind', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1, 1, 1], children: [pane('terminal'), pane('chat'), pane('told'), pane('resting')] } },
    ],
    sessions: sessions.map((s, i) => ({ ...s, createdAt: i + 1 })),
    settings: { shell: "node '" + script + "' shell", commands: { claude: `node "${script}" claude` } },
  }))
  const cutOff = join(userData, 'working-sessions.json')
  writeFileSync(cutOff, JSON.stringify(['shown', ...['terminal', 'chat', 'told'].map((id) => (how === 'background' ? { background: id } : id))]))
  const lines = (id, file) => (existsSync(join(userData, id, file)) ? readFileSync(join(userData, id, file), 'utf8').trim().split('\n') : [])
  const asked = (id) => lines(id, 'submitted').filter((line) => line.includes('Please continue')).length
  const start = async (keep) => {
    const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: {
      ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
      OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: join(userData, 'fake-config'),
      OYAKATA_TEST_SYSTEM_ROOM: roomFile, OYAKATA_KEEP_SESSIONS: keep ? '1' : '0',
    } })
    await app.firstWindow()
    return app
  }

  const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
  const unread = () => saved().sessions.filter((s) => s.unread).map((s) => s.id).sort().join()
  const noneAsked = async (app, who) => {
    for (let i = 0; i < 2; i++) await advanceMainTime(app, GAP_MS)
    await new Promise((done) => setTimeout(done, 3000))
    assert.equal(asked('terminal') + asked('chat') + asked('told'), 0, `${who} should not be asked`)
  }
  const waits = () => JSON.parse(readFileSync(cutOff, 'utf8')).map((one) => one.waits).filter(Boolean).sort().join()
  let app = await start(runsOn)
  try {
    assert(await until(() => waits() === 'shown'), `the one shown should wait for its turn: ${readFileSync(cutOff, 'utf8')}`)
    room(0.1)
    assert(await until(() => asked('shown') === 1, 60_000), `the one shown should be asked first: ${sessions.map(({ id }) => `${id} ${lines(id, 'runs').length} ${lines(id, 'submitted').join('|')}`).join(', ')}; ${readFileSync(cutOff, 'utf8')}; ${(await app.windows()[0].locator('.pane').first().innerText()).slice(0, 400)}`)
    assert(await until(() => ['terminal', 'chat', 'told', 'resting'].every((id) => lines(id, 'runs').length === 1)), 'the others should have started')
    // No room again: however long the others take to be ready, none is asked yet. They wait for
    // their turn, and are kept as waiting for it.
    room(1)
    if (runsOn) assert(await until(() => waits() === 'chat,terminal,told'), `they should be kept as waiting: ${readFileSync(cutOff, 'utf8')}`)
    assert.equal(asked('terminal') + asked('chat') + asked('told'), 0, 'none of them should have been asked yet')
    // One that was not cut off asks for the same turns (a chat waiting for its usage limit does): it is not kept as cut off.
    assert.equal(await app.windows()[0].evaluate(() => window.oyakata.goOnTurn('resting', false)), false)
    assert(!readFileSync(cutOff, 'utf8').includes('resting'), 'one not cut off should not be kept as waiting')
    if (how === 'background') {
      const left = () => JSON.parse(readFileSync(cutOff, 'utf8')).filter((one) => one.background && one.waits).map((one) => one.background).sort().join()
      assert(await until(() => left() === 'chat,terminal,told'), `they should be kept as waiting to be told: ${readFileSync(cutOff, 'utf8')}`)
      const stopped = (id) => lines(id, 'submitted').filter((line) => line.includes('the work you had left running in the background stopped')).length
      assert.equal(stopped('chat') + stopped('told') + stopped('terminal'), 0, 'none should have been told yet')
      // The page hears that the one in a terminal gets to work, and ends its turn.
      await app.evaluate(({ BrowserWindow }) => {
        const page = BrowserWindow.getAllWindows()[0].webContents
        for (const status of ['working', 'waiting']) page.send('agent:status', 'terminal', status, 'hooks', false)
      })
      room(0.1)
      await advanceMainTime(app, GAP_MS)
      assert(await until(() => stopped('chat') + stopped('told') === 1), 'one should be told')
      await advanceMainTime(app, GAP_MS)
      assert(await until(() => stopped('chat') === 1 && stopped('told') === 1), 'the other should be told after it')
      await noneAsked(app, 'those told of their work in the background')
      assert.deepEqual([stopped('chat'), stopped('told'), stopped('terminal'), stopped('resting'), stopped('shown')], [1, 1, 0, 0, 0], 'each is told once, but for the one that got to work')
      console.log('PASS those that waited for work in the background are told that it stopped')
    }
    if (how === 'at work') {
      assert(await until(() => waits() === 'chat,terminal,told'), `they should be kept as waiting: ${readFileSync(cutOff, 'utf8')}`)
      // The page hears that two of them get to work, and end their turns.
      await app.evaluate(({ BrowserWindow }) => {
        const page = BrowserWindow.getAllWindows()[0].webContents
        for (const id of ['terminal', 'chat']) for (const status of ['working', 'waiting']) page.send('agent:status', id, status, 'hooks', false)
      })
      room(0.1)
      await advanceMainTime(app, GAP_MS)
      assert(await until(() => asked('told') === 1, 60_000), 'the one that did not get to work should be asked')
      for (let i = 0; i < 2; i++) await advanceMainTime(app, GAP_MS)
      await new Promise((done) => setTimeout(done, 3000))
      assert.deepEqual(['terminal', 'chat', 'told'].map(asked), [0, 0, 1], 'one that got to work while it waited should not be asked')
      console.log('PASS one that gets to work while it waits is not asked')
    }
    if (how === 'turned off') {
      const page = app.windows()[0]
      await page.getByRole('button', { name: 'Settings' }).click()
      await page.locator('.modal').getByRole('button', { name: 'Agents', exact: true }).click()
      await page.locator('.modal').getByRole('checkbox', { name: 'Continue interrupted work after a restart' }).uncheck()
      assert(await until(() => saved().settings?.continueAfterRestart === false), 'the choice should be kept')
      assert(await until(() => unread() === 'chat,terminal,told'), `those still waiting should be marked unread: ${unread()}`)
      room(0.1)
      await noneAsked(app, 'those waiting as it was turned off')
      assert.equal(readFileSync(cutOff, 'utf8'), '[]', 'none is kept as waiting any more')
    }
  } finally {
    await closeApp(app, 'first', 30_000, { leaves: runsOn })
  }

  if (how === 'background' || how === 'at work') continue
  if (how === 'turned off') {
    const { sessions: kept, ...rest } = saved()
    writeFileSync(join(userData, 'state.json'), JSON.stringify({ ...rest, sessions: kept.map(({ unread: _, ...one }) => one) }))
    writeFileSync(cutOff, JSON.stringify(['terminal', { waits: 'chat' }]))
    app = await start(false)
    try {
      assert(await until(() => ['terminal', 'chat'].every((id) => lines(id, 'runs').length === 2), 60_000), 'they should have been resumed')
      assert(await until(() => unread() === 'chat,terminal'), `those cut off should be marked unread: ${unread()}`)
      await noneAsked(app, 'those cut off with it turned off')
      assert.equal(readFileSync(cutOff, 'utf8'), '[]', 'none is kept to be asked later')
      console.log('PASS turned off, none is asked and those cut off are marked unread')
    } finally {
      await closeApp(app, 'second')
    }
    continue
  }

  // No room to start or ask any: the message is there before its session's turn comes.
  room(1)
  app = await start(false)
  try {
    await app.evaluate(({ ipcMain, BrowserWindow }, task) => {
      const starts = [{ n: 9001, task }]
      ipcMain.removeHandler('scheduled:starts')
      ipcMain.handle('scheduled:starts', () => starts.splice(0))
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send('scheduled:waiting')
    }, { id: 'task', name: 'Task', vendor: 'claude', cwd: join(userData, 'told'), prompt: 'Water the plants', continueSessionId: 'told' })
    assert(await until(() => lines('told', 'submitted').some((line) => line.includes('Water the plants')), 60_000), `the message on its way should have come (sessions ran on: ${runsOn}): ${lines('told', 'submitted').join('|')}`)
    room(0.1)
    assert(await until(() => asked('terminal') + asked('chat') === 1), `one that waited should be asked once the app is back (sessions ran on: ${runsOn})`)
    await advanceMainTime(app, GAP_MS)
    assert(await until(() => asked('terminal') === 1 && asked('chat') === 1), `the other should be asked after it (${asked('terminal')} ${asked('chat')}, sessions ran on: ${runsOn})`)
    // Time enough for one asked wrongly to show.
    await advanceMainTime(app, GAP_MS)
    await new Promise((done) => setTimeout(done, 3000))
    assert.deepEqual(sessions.map(({ id }) => asked(id)), [1, 1, 1, 0, 0], 'each cut off is asked once, but for the one with a message; the one at rest never')
    assert.equal(lines('terminal', 'runs').length, runsOn ? 1 : 2, 'one that ran on is not started again')
    assert(!/terminal|chat/.test(JSON.stringify(JSON.parse(readFileSync(cutOff, 'utf8')).filter((one) => one.waits))), 'none is kept as waiting any more')
    console.log(`PASS those still waiting are asked after another restart (${runsOn ? 'they ran on in the session host' : 'they were resumed'})`)
  } finally {
    await closeApp(app, 'second')
  }
}
