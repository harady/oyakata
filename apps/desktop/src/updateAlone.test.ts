import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { HOST_RENEWAL } from './shared/hostRenewal.ts'

loadAsBuilt()
const { argsToStartAgain, LOOK_EVERY_MS, QUIET_MS, TELL_AFTER_MS, UpdateAlone } = await import('./main/updateAlone.ts')

test('starting again by itself passes on the options only, and none at all beside a link', () => {
  assert.deepEqual(argsToStartAgain(['app', '--enable-logging', 'some folder', '--resume-claude', 'an id'], false), ['--enable-logging'])
  assert.deepEqual(argsToStartAgain(['app', '--updated', 'oyakata://new?message=hi', '--stop-the-sessions'], false), [])
  assert.deepEqual(argsToStartAgain(['app', '--opened-at-login', '--enable-logging'], false), ['--enable-logging'])
  // From source the app's own folder comes first and stays.
  assert.deepEqual(argsToStartAgain(['electron', '.', 'some folder'], true), ['.'])
})

const DAY = 24 * 60 * 60_000
const START = 1_800_000_000_000
const place = () => join(mkdtempSync(join(tmpdir(), 'oyakata-alone-')), 'update-alone.json')

/** An app at 1.0.0 with 1.0.1 ready, no window open and nothing going on, but for what is given. */
function app(file = place(), version = '1.0.0') {
  const now = { ready: '1.0.1' as string | null, wanted: true, windowOpen: false, busy: null as string | null, notNow: false, besides: null as string | null, installable: true }
  const done = { went: 0, told: [] as string[], at: START, checks: 0 }
  const alone = new UpdateAlone(file, version)
  const parts = {
    ready: () => now.ready, wanted: () => now.wanted, windowOpen: () => now.windowOpen, busy: () => now.busy, notNow: () => now.notNow,
    busyBesides: async () => {
      done.checks++
      return now.besides
    },
    installable: async () => now.installable, go: () => void done.went++, tell: (v: string) => void done.told.push(v),
  }
  /** Time goes by, with the looks in it. */
  const pass = async (ms: number) => {
    for (const end = done.at + ms; done.at < end && !done.went; ) await alone.look(parts, (done.at += LOOK_EVERY_MS))
  }
  return { file, now, done, alone, pass }
}

test('it is taken once nothing has gone on for ten minutes', async () => {
  const a = app()
  await a.pass(QUIET_MS - LOOK_EVERY_MS)
  assert.equal(a.done.went, 0)
  await a.pass(3 * LOOK_EVERY_MS)
  assert.equal(a.done.went, 1)
})

test('it is not taken with a window open, with a session at work, when not wanted, or with nothing ready', async () => {
  for (const change of [{ windowOpen: true }, { busy: 'a session' }, { wanted: false }, { ready: null }, { notNow: true }, { besides: 'a terminal' }, { installable: false }]) {
    const a = app()
    Object.assign(a.now, change)
    await a.pass(4 * QUIET_MS)
    assert.equal(a.done.went, 0, JSON.stringify(change))
  }
})

test('what went on begins the ten minutes anew; what is over in a moment is only waited for', async () => {
  const a = app()
  await a.pass(QUIET_MS - LOOK_EVERY_MS)
  a.now.busy = 'a session'
  await a.pass(LOOK_EVERY_MS)
  a.now.busy = null
  await a.pass(QUIET_MS - LOOK_EVERY_MS)
  assert.equal(a.done.went, 0)
  const b = app()
  b.now.notNow = true
  await b.pass(2 * QUIET_MS)
  b.now.notNow = false
  await b.pass(LOOK_EVERY_MS)
  assert.equal(b.done.went, 1)
})

test('a busy terminal is checked less often until a full quiet period can start', async () => {
  const a = app()
  a.now.besides = 'a terminal'
  await a.pass(DAY)
  assert.equal(a.done.went, 0)
  assert.equal(a.done.checks, DAY / QUIET_MS)
  a.now.besides = null
  const before = a.done.checks
  await a.pass(QUIET_MS)
  assert.equal(a.done.went, 0)
  await a.pass(LOOK_EVERY_MS)
  assert.equal(a.done.went, 1)
  assert.equal(a.done.checks - before, QUIET_MS / LOOK_EVERY_MS + 2)
})

test('a program that ended just before installation starts the quiet time anew', async () => {
  const a = app()
  a.now.besides = 'a terminal'
  await a.pass(QUIET_MS)
  a.now.besides = null
  await a.pass(QUIET_MS)
  assert.equal(a.done.went, 0)
  await a.pass(LOOK_EVERY_MS)
  assert.equal(a.done.went, 1)
})

test('a terminal starting a program during the installer check holds the restart', async () => {
  const a = app()
  await a.pass(QUIET_MS)
  let running = false
  await a.alone.look({
    ready: () => '1.0.1', wanted: () => true, windowOpen: () => false, busy: () => null, notNow: () => false,
    busyBesides: async () => running ? 'a terminal' : null,
    installable: async () => (running = true), go: () => a.done.went++, tell: () => {},
  }, a.done.at + LOOK_EVERY_MS)
  assert.ok(running)
  assert.equal(a.done.went, 0)
})

test('a failed version is remembered even if its record was unavailable at startup', async () => {
  const file = place()
  mkdirSync(file)
  const a = app(file)
  assert.equal(a.alone.back(false, START), false)
  rmdirSync(file)
  writeFileSync(file, JSON.stringify({ failed: ['1.0.1'] }))
  await a.pass(2 * QUIET_MS)
  assert.equal(a.done.went, 0)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).failed, ['1.0.1'])
  a.now.ready = '1.0.2'
  await a.pass(2 * QUIET_MS)
  assert.equal(a.done.went, 1)
})

test('time the computer slept through does not count as quiet', async () => {
  const a = app()
  await a.pass(QUIET_MS / 2)
  a.done.at += 60 * 60_000
  await a.pass(LOOK_EVERY_MS)
  assert.equal(a.done.went, 0)
})

test('back with the new version it opens no window, and takes the next one a day later', async () => {
  const a = app()
  await a.pass(2 * QUIET_MS)
  const b = app(a.file, '1.0.1')
  assert.equal(b.alone.back(true, a.done.at + 20_000), true)
  b.now.ready = '1.0.2'
  b.done.at = a.done.at + 20_000
  await b.pass(DAY - QUIET_MS - 60_000)
  assert.equal(b.done.went, 0)
  await b.pass(3 * QUIET_MS)
  assert.equal(b.done.went, 1)
})

test('opened by the person, or long after, it opens its window', async () => {
  for (const [byInstaller, after] of [[false, 20_000], [true, 60 * 60_000]] as const) {
    const a = app()
    await a.pass(2 * QUIET_MS)
    assert.equal(app(a.file, '1.0.1').alone.back(byInstaller, a.done.at + after), false)
  }
  assert.equal(app().alone.back(true, START), false)
})

test('a version that was not installed is not tried again, the one after it is', async () => {
  const a = app()
  await a.pass(2 * QUIET_MS)
  const b = app(a.file)
  assert.equal(b.alone.back(true, a.done.at + 20_000), true)
  // Said once: started again, it opens as usual.
  assert.equal(app(a.file).alone.back(true, a.done.at + 40_000), false)
  b.done.at = a.done.at + DAY
  await b.pass(DAY)
  assert.equal(b.done.went, 0)
  b.now.ready = '1.0.2'
  await b.pass(2 * QUIET_MS)
  assert.equal(b.done.went, 1)
})

test('one that waits three days with no window open is told of once', async () => {
  const a = app()
  a.now.busy = 'a session'
  await a.pass(TELL_AFTER_MS - 2 * LOOK_EVERY_MS)
  assert.equal(a.done.told.length, 0)
  // Also when the app was started again meanwhile.
  const b = app(a.file)
  b.now.busy = 'a session'
  b.done.at = a.done.at
  await b.pass(DAY)
  assert.deepEqual(b.done.told, ['1.0.1'])
  // A window opened, it was there to be seen: the days are counted anew.
  b.now.windowOpen = true
  await b.pass(LOOK_EVERY_MS)
  b.now.windowOpen = false
  await b.pass(TELL_AFTER_MS / 2)
  assert.equal(b.done.told.length, 1)
})

test('a file that cannot be read counts as none', async () => {
  const file = place()
  writeFileSync(file, '{"going":7,"failed":"1.0.1","waits":[]}')
  const a = app(file)
  assert.equal(a.alone.back(true, START), false)
  await a.pass(2 * QUIET_MS)
  assert.equal(a.done.went, 1)
})

test('the update files say which session hosts the version goes on with', () => {
  const yml = readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8')
  assert.match(yml, new RegExp(`^releaseInfo:\\r?\\n  vendor:\\r?\\n    hostRenewal: ${HOST_RENEWAL}\\r?$`, 'm'))
})
