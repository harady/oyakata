// When the installed app looks for an update: not while it starts, not once it is asked to quit, and
// with the settings chosen meanwhile; then by the hour, sooner after a check that came to nothing,
// and once the computer wakes. And what Latest takes from GitHub. electron, electron-updater and the
// timers are stand-ins: nothing is fetched or installed.

import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

type Timer = { run: () => void; ms: number; unref: () => Timer }

const appFolder = mkdtempSync(join(tmpdir(), 'oyakata-updater-start-'))
writeFileSync(join(appFolder, 'package.json'), '{}')

const quitAsked: (() => void)[] = []
const woken: (() => void)[] = []
/** What GitHub answers, by address; anything else is not there. */
const github = new Map<string, string>()
const events = new Map<string, (info: { version: string }) => void>()
const updater = {
  loads: 0,
  checks: 0,
  autoDownload: false,
  autoInstallOnAppQuit: false,
  httpExecutor: {} as { addTimeOutHandler?: unknown },
  on: (name: string, listener: (info: { version: string }) => void) => events.set(name, listener),
  available: false,
  beforeAnswer: () => {},
  downloads: 0,
  downloadUpdate: async () => {
    updater.downloads++
    events.get('update-downloaded')?.({ version: '0.1.8' })
  },
  feed: {} as Record<string, unknown>,
  setFeedURL: (feed: Record<string, unknown>) => {
    updater.feed = feed
  },
  failing: false,
  checkForUpdates: async () => {
    updater.checks++
    updater.beforeAnswer()
    if (updater.failing) throw new Error('net::ERR_INTERNET_DISCONNECTED')
    if (updater.available) {
      events.get('update-available')?.({ version: '0.1.8' })
      if (updater.autoDownload) await updater.downloadUpdate()
    }
    return { isUpdateAvailable: updater.available }
  },
}
/** What unpacks an update on a Mac. */
const squirrel = {
  heard: new Map<string, () => void>(),
  on: (name: string, listener: () => void) => squirrel.heard.set(name, listener),
  checks: 0,
  checkForUpdates: () => {
    squirrel.checks++
  },
}
Object.assign(globalThis, {
  standInApp: { isPackaged: true, getAppPath: () => appFolder, getVersion: () => '0.1.7', getPath: () => join(appFolder, 'not there', 'app.exe'), on: (_name: string, listener: () => void) => quitAsked.push(listener) },
  standInNet: { fetch: async (url: string) => new Response(github.get(url) ?? null, { status: github.has(url) ? 200 : 404 }) },
  standInPower: { on: (_name: string, listener: () => void) => woken.push(listener) },
  standInUpdater: updater,
  standInSquirrel: squirrel,
})
loadAsBuilt({
  electron: 'export const app = globalThis.standInApp, net = globalThis.standInNet, powerMonitor = globalThis.standInPower, autoUpdater = globalThis.standInSquirrel',
  'electron-updater': 'globalThis.standInUpdater.loads++; export default { autoUpdater: globalThis.standInUpdater }',
})

// A test run of the app never installs, which would hide what the setting does.
delete process.env.OYAKATA_HIDDEN
delete process.env.OYAKATA_UPDATE_URL
delete process.env.OYAKATA_UPDATE_GITHUB_URL

// The real wait, kept from before the timers are replaced.
const realTimeout = setTimeout
const pause = (ms: number): Promise<void> => new Promise((done) => realTimeout(done, ms))

const MINUTE = 60_000
const waiting = new Set<Timer>()
const timer = (run: () => void, ms: number): Timer => {
  const made: Timer = { run, ms, unref: () => made }
  return made
}

/** The module afresh each time (its state is its own), with the timers it sets held here. */
async function withUpdater(name: string, check: (module: typeof import('./main/updater.ts')) => Promise<void>): Promise<void> {
  const module = (await import(`./main/updater.ts?${name}`)) as typeof import('./main/updater.ts')
  const real = { setTimeout, clearTimeout }
  waiting.clear()
  quitAsked.length = 0
  woken.length = 0
  github.clear()
  events.clear()
  Object.assign(updater, { loads: 0, checks: 0, feed: {}, failing: false, downloads: 0, available: false, beforeAnswer: () => {} })
  Object.assign(globalThis, {
    setTimeout: (run: () => void, ms: number) => {
      const made = timer(run, ms)
      waiting.add(made)
      return made
    },
    clearTimeout: (set: Timer | undefined) => set && waiting.delete(set),
  })
  try {
    await check(module)
  } finally {
    module.stopUpdater()
    Object.assign(globalThis, real)
  }
}

const only = (): Timer => {
  assert.equal(waiting.size, 1, 'one check is waiting')
  return [...waiting][0]!
}
/** Runs the waiting check, waits, in real time, for its end, and gives how long until the next. */
async function elapse(module: typeof import('./main/updater.ts')): Promise<number> {
  const due = only()
  waiting.delete(due)
  due.run()
  for (let i = 0; i < 500 && module.updateStatus().kind === 'checking'; i++) await pause(10)
  // The next one is set as the check ends, after what it found is told.
  await pause(0)
  return only().ms
}

test('the first check waits, is put off by a quit, and takes the setting chosen meanwhile', async () => {
  await withUpdater('first', async (module) => {
    module.startUpdater(() => {}, undefined, true)
    assert.equal(updater.loads, 0, 'electron-updater is not loaded while the app starts')
    assert.equal(only().ms, 5_000)

    const first = only()
    for (const listener of quitAsked) listener()
    assert.notEqual(only(), first, 'a quit puts the check off by as long again')
    assert.equal(updater.checks, 0)

    module.setInstallOnQuit(false)
    assert.equal(updater.loads, 0, 'changing the setting does not load it')

    assert.equal(await elapse(module), 240 * MINUTE, 'Stable is looked at every four hours')
    assert.equal(updater.loads, 1)
    assert.equal(typeof updater.httpExecutor.addTimeOutHandler, 'function', 'a silent server is given up on')
    assert.equal(updater.checks, 1)
    assert.equal(updater.autoInstallOnAppQuit, false, 'the setting chosen before it was loaded holds')

    module.setInstallOnQuit(true)
    assert.equal(updater.autoInstallOnAppQuit, true)
    const next = only()
    for (const listener of quitAsked) listener()
    assert.equal(only(), next, 'once checked, a quit sets no other check')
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

test('a check that failed is tried again soon, then by the hour, and once the computer wakes', async () => {
  await withUpdater('failing', async (module) => {
    module.startUpdater(() => {}, undefined, true)
    const first = only()
    for (const listener of woken) listener()
    assert.equal(only(), first, 'waking before the first check leaves it as it is')

    updater.failing = true
    const waits = []
    for (let i = 0; i < 4; i++) waits.push((await elapse(module)) / MINUTE)
    assert.deepEqual(waits, [10, 30, 60, 60])
    assert.equal(module.updateStatus().kind, 'failed')

    for (const listener of woken) listener()
    assert.equal(only().ms, 30_000, 'the network is given time to come back')
    updater.failing = false
    assert.equal(await elapse(module), 240 * MINUTE, 'once it worked, back to every four hours')
    assert.equal(module.updateStatus().kind, 'up-to-date')
  })
})

test('Latest passes over a version whose files are not there yet', async () => {
  await withUpdater('latest', async (module) => {
    const releases = 'https://github.com/harady/oyakata/releases'
    const feedOf = (...versions: string[]): string => versions.map((v) => `<link rel="alternate" type="text/html" href="${releases}/tag/v${v}"/>`).join('\n')
    module.startUpdater(() => {}, undefined, true, 'latest')

    github.set(`${releases}.atom`, feedOf('0.1.8', '0.1.7'))
    assert.equal(await elapse(module), 10 * MINUTE)
    assert.deepEqual(module.updateStatus(), { kind: 'preparing', version: '0.1.8' })
    assert.equal(updater.checks, 0, 'nothing to install yet')

    github.set(`${releases}.atom`, feedOf('0.1.9', '0.1.8', '0.1.7'))
    for (const name of ['latest.yml', 'latest-arm64.yml', 'latest-mac.yml', 'latest-linux.yml', 'latest-linux-arm64.yml']) github.set(`${releases}/download/v0.1.8/${name}`, 'version: 0.1.8')
    assert.equal(await elapse(module), 60 * MINUTE, 'Latest is looked at every hour')
    assert.equal(updater.checks, 1)
    assert.equal(updater.feed.url, `${releases}/download/v0.1.8/`)

    github.set(`${releases}.atom`, feedOf('0.1.7', '0.1.6'))
    await elapse(module)
    assert.equal(module.updateStatus().kind, 'up-to-date')
    assert.equal(updater.checks, 1, 'and nothing older is ever asked for')
  })
})

test('notify offers a download and only the first press starts it', async () => {
  await withUpdater('notify', async (module) => {
    module.startUpdater(() => {}, undefined, true, 'stable', 'notify')
    updater.available = true
    await elapse(module)
    assert.deepEqual(module.updateStatus(), { kind: 'available', version: '0.1.8' })
    await module.checkForUpdates()
    assert.equal(updater.downloads, 0)
    await Promise.all([module.downloadUpdate(), module.downloadUpdate()])
    assert.equal(updater.downloads, 1)
    assert.deepEqual(module.updateStatus(), { kind: 'ready', version: '0.1.8' })
  })
})

test('off skips startup, wake, source changes and retries while manual checks still work', async () => {
  await withUpdater('off', async (module) => {
    module.startUpdater(() => {}, undefined, true, 'stable', 'off')
    for (const listener of woken) listener()
    module.setUpdateChannel('latest')
    module.setUpdateChannel('stable')
    assert.equal(waiting.size, 0)
    assert.equal(updater.loads, 0)
    updater.available = true
    await module.checkForUpdates()
    assert.equal(module.updateStatus().kind, 'available')
    assert.equal(updater.downloads, 0)
    assert.equal(waiting.size, 0)
    await module.downloadUpdate()
    assert.equal(updater.downloads, 1)
    assert.equal(waiting.size, 0)
  })
})

test('turning off automatic checks during a request discards the answer before it can download', async () => {
  await withUpdater('in-flight', async (module) => {
    module.startUpdater(() => {}, undefined, true)
    updater.available = true
    updater.beforeAnswer = () => module.setUpdateMode('off')
    await module.checkForUpdates(true)
    assert.equal(updater.downloads, 0)
    assert.equal(module.updateStatus().kind, 'none')
    assert.equal(waiting.size, 0)
    await module.checkForUpdates()
    assert.equal(module.updateStatus().kind, 'available')
    module.setUpdateChannel('latest')
    assert.equal(module.updateStatus().kind, 'none', 'a download from the previous source is no longer offered')
    assert.equal(waiting.size, 0)
  })
})

test('changing mode cancels pending checks and restores automatic downloads', async () => {
  await withUpdater('change', async (module) => {
    module.startUpdater(() => {}, undefined, true)
    only()
    module.setUpdateMode('off')
    assert.equal(waiting.size, 0)
    module.setUpdateMode('notify')
    await elapse(module)
    assert.equal(updater.autoDownload, false)
    module.setUpdateMode('off')
    assert.equal(waiting.size, 0)
    module.setUpdateMode('download')
    updater.available = true
    await elapse(module)
    assert.equal(updater.downloads, 1)
    assert.equal(module.updateStatus().kind, 'ready')
  })
})

// On a Mac it is Squirrel that says whether an update can be installed.
const looked = { skip: process.platform === 'darwin' }

test('a downloaded update that is gone or damaged is downloaded again before the app closes for it', looked, async () => {
  await withUpdater('damaged', async (module) => {
    const file = join(appFolder, 'setup.exe')
    const download = { file, downloadedFileInfo: { sha512: createHash('sha512').update('installer').digest('base64') } }
    Object.assign(updater, { downloadedUpdateHelper: download })
    writeFileSync(file, 'installer')
    const told: unknown[] = []
    module.startUpdater((status) => told.push(status), undefined, true)
    updater.available = true
    await elapse(module)
    assert.equal(await module.readyToInstall(), true)
    assert.equal(updater.downloads, 1)

    writeFileSync(file, 'instal')
    const again = updater.downloadUpdate
    let left = true
    updater.downloadUpdate = async () => {
      left = existsSync(file)
      await again()
    }
    told.length = 0
    assert.equal(await module.readyToInstall(), false)
    updater.downloadUpdate = again
    assert.equal(left, false, 'the damaged file is not taken for the update')
    assert.equal(updater.downloads, 2)
    assert.deepEqual(told, [{ kind: 'downloading', version: '0.1.8', percent: 0, again: true }, { kind: 'ready', version: '0.1.8' }])

    // What comes is damaged again: electron-updater refuses it. Said, and not downloaded over and over.
    writeFileSync(file, 'instal')
    updater.downloadUpdate = async () => {
      updater.downloads++
      throw Error('sha512 checksum mismatch')
    }
    assert.equal(await module.readyToInstall(), false)
    assert.equal(module.updateStatus().kind, 'failed')
    assert.equal(await module.readyToInstall(), false)
    assert.equal(updater.downloads, 3, 'once for each time it was asked for')
    updater.downloadUpdate = again
  })
})

test('on a Mac, an update Squirrel could not unpack is downloaded again before the app lets go of anything', async () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' })
  try {
    await withUpdater('unpacked', async (module) => {
      const file = join(appFolder, 'update.zip')
      writeFileSync(file, 'update')
      Object.assign(updater, { downloadedUpdateHelper: { file, downloadedFileInfo: null } })
      const told: unknown[] = []
      module.startUpdater((status) => told.push(status), undefined, true)
      updater.available = true
      await elapse(module)

      let answer: boolean | undefined
      const asking = module.readyToInstall().then((can) => (answer = can))
      await pause(20)
      assert.equal(answer, undefined, 'waits while Squirrel unpacks it')
      told.length = 0
      squirrel.heard.get('error')!()
      await asking
      assert.equal(answer, false)
      assert.equal(existsSync(file), false, 'the same file is not taken again')
      assert.equal(updater.downloads, 2)
      assert.deepEqual(told, [{ kind: 'downloading', version: '0.1.8', percent: 0, again: true }, { kind: 'ready', version: '0.1.8' }])

      squirrel.heard.get('update-downloaded')!()
      assert.equal(await module.readyToInstall(), true)
      squirrel.heard.get('error')!()
      assert.equal(await module.readyToInstall(), true, 'the one unpacked is still there')
      assert.equal(squirrel.checks, 0, 'electron-updater had it unpacked')
    })
    await withUpdater('unpacked-when-asked', async (module) => {
      module.startUpdater(() => {}, undefined, false)
      updater.available = true
      await elapse(module)
      const asking = module.readyToInstall()
      assert.equal(squirrel.checks, 1, 'not installed on quitting, it is unpacked only now')
      squirrel.heard.get('update-downloaded')!()
      assert.equal(await asking, true)
    })
    await withUpdater('unpacked-silent', async (module) => {
      module.startUpdater(() => {}, undefined, true)
      updater.available = true
      await elapse(module)
      const asking = module.readyToInstall()
      const limit = [...waiting].find((t) => t.ms === 2 * MINUTE)!
      limit.run()
      assert.equal(await asking, false, 'Squirrel is not waited for without end')
    })
  } finally {
    Object.defineProperty(process, 'platform', platform)
  }
})

test('an update that is gone is not begun on quitting, and one that is there is', looked, async () => {
  for (const there of [true, false]) {
    await withUpdater(`quit-${there}`, async (module) => {
      const file = join(appFolder, 'quit.exe')
      if (there) writeFileSync(file, 'installer')
      else rmSync(file, { force: true })
      Object.assign(updater, { downloadedUpdateHelper: { file, downloadedFileInfo: { sha512: createHash('sha512').update('installer').digest('base64') } } })
      module.startUpdater(() => {}, undefined, true)
      assert.equal(module.lookBeforeInstallOnQuit(), null, 'nothing is ready')
      updater.available = true
      await elapse(module)
      await module.lookBeforeInstallOnQuit()
      assert.equal(updater.autoInstallOnAppQuit, there)
      assert.equal(module.lookBeforeInstallOnQuit(), null, 'quitting waits for it once')
    })
  }
})

after(() => rmSync(appFolder, { recursive: true, force: true }))
