// When the installed app first looks for an update: not while it starts, not once it is asked to
// quit, and with the settings chosen meanwhile. electron, electron-updater and the timers are
// stand-ins: nothing is fetched or installed.

import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

type Timer = { run: () => void; ms: number; unref: () => Timer }

const appFolder = mkdtempSync(join(tmpdir(), 'oyakata-updater-start-'))
writeFileSync(join(appFolder, 'package.json'), '{}')

const quitAsked: (() => void)[] = []
const updater = {
  loads: 0,
  checks: 0,
  autoDownload: false,
  autoInstallOnAppQuit: false,
  httpExecutor: {} as { addTimeOutHandler?: unknown },
  on: () => {},
  setFeedURL: () => {},
  checkForUpdates: async () => {
    updater.checks++
    return { isUpdateAvailable: false }
  },
}
Object.assign(globalThis, {
  standInApp: { isPackaged: true, getAppPath: () => appFolder, on: (_name: string, listener: () => void) => quitAsked.push(listener) },
  standInUpdater: updater,
})
loadAsBuilt({
  electron: 'export const app = globalThis.standInApp',
  'electron-updater': 'globalThis.standInUpdater.loads++; export default { autoUpdater: globalThis.standInUpdater }',
})

// A test run of the app never installs, which would hide what the setting does.
delete process.env.OYAKATA_HIDDEN
delete process.env.OYAKATA_UPDATE_URL

// The real wait, kept from before the timers are replaced.
const realTimeout = setTimeout
const pause = (ms: number): Promise<void> => new Promise((done) => realTimeout(done, ms))

const waiting = new Set<Timer>()
const every: number[] = []
const timer = (run: () => void, ms: number): Timer => {
  const made: Timer = { run, ms, unref: () => made }
  return made
}

/** The module afresh each time (its state is its own), with the timers it sets held here. */
async function withUpdater(name: string, check: (module: typeof import('./main/updater.ts')) => Promise<void>): Promise<void> {
  const module = (await import(`./main/updater.ts?${name}`)) as typeof import('./main/updater.ts')
  const real = { setTimeout, clearTimeout, setInterval }
  waiting.clear()
  quitAsked.length = 0
  every.length = 0
  Object.assign(globalThis, {
    setTimeout: (run: () => void, ms: number) => {
      const made = timer(run, ms)
      waiting.add(made)
      return made
    },
    clearTimeout: (set: Timer | undefined) => set && waiting.delete(set),
    setInterval: (run: () => void, ms: number) => {
      every.push(ms)
      return timer(run, ms)
    },
  })
  try {
    await check(module)
  } finally {
    module.stopUpdater()
    Object.assign(globalThis, real)
  }
}

const only = (): Timer => {
  assert.equal(waiting.size, 1, 'one first check is waiting')
  return [...waiting][0]!
}
/** Runs the waiting first check and waits, in real time, for it to have asked. */
async function elapse(): Promise<void> {
  const due = only()
  waiting.delete(due)
  const before = updater.checks
  due.run()
  for (let i = 0; i < 500 && updater.checks === before; i++) await pause(10)
}

test('the first check waits, is put off by a quit, and takes the setting chosen meanwhile', async () => {
  await withUpdater('first', async (module) => {
    module.startUpdater(() => {}, undefined, true)
    assert.equal(updater.loads, 0, 'electron-updater is not loaded while the app starts')
    assert.equal(only().ms, 5_000)
    assert.deepEqual(every, [4 * 60 * 60 * 1000])

    const first = only()
    for (const listener of quitAsked) listener()
    assert.notEqual(only(), first, 'a quit puts the check off by as long again')
    assert.equal(updater.checks, 0)

    module.setInstallOnQuit(false)
    assert.equal(updater.loads, 0, 'changing the setting does not load it')

    await elapse()
    assert.equal(updater.loads, 1)
    assert.equal(typeof updater.httpExecutor.addTimeOutHandler, 'function', 'a silent server is given up on')
    assert.equal(updater.checks, 1)
    assert.equal(updater.autoInstallOnAppQuit, false, 'the setting chosen before it was loaded holds')

    module.setInstallOnQuit(true)
    assert.equal(updater.autoInstallOnAppQuit, true)
    for (const listener of quitAsked) listener()
    assert.equal(waiting.size, 0, 'once checked, a quit sets no other check')
  })
})

test('an app that is going cancels the first check', async () => {
  await withUpdater('going', async (module) => {
    module.startUpdater(() => {}, undefined, true)
    only()
    module.stopUpdater()
    assert.equal(waiting.size, 0)
  })
})

after(() => rmSync(appFolder, { recursive: true, force: true }))
