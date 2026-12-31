// Restarting to update is quitting: it counts as agreed to before the sessions are stopped or let go,
// so a turn it cuts off is still under way for the new version (see `leaving` in attention.ts). The
// restart and the quitting are the real ones; what the app runs, and the installer, are stand-ins.

import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

const app = {
  hostOutlives: false,
  /** Whether a window holds file edits that are not saved, which the app asks about. */
  edits: false,
  /** Called as the sessions are stopped, or left to the host. */
  sessionsGo: (_how: 'stopped' | 'left') => {},
  restarts: 0,
  /** Whether the update's installer can do its work. */
  installable: true,
  /** Whether the installer begins; how the app was started again and quit. */
  begins: true,
  again: [] as string[],
  args: [] as string[],
  /** The app's own events, and what quitting did with the sessions. */
  on: {} as Record<string, (event: { preventDefault(): void }) => void>,
  did: [] as string[],
}
Object.assign(globalThis, { standInRestart: app })

/** A stand-in for each module quit.ts takes from the app, with every name it takes. */
function standInsForQuit(): Record<string, string> {
  const source = readFileSync(new URL('./main/quit.ts', import.meta.url), 'utf8')
  const names: Record<string, Set<string>> = {}
  for (const [, list, from] of source.matchAll(/^import \{([^}]+)\} from '([^']+)'/gm)) {
    if (from === '@oyakata/core' || from === './quitHold' || from === './updateAlone' || from!.startsWith('node:')) continue
    const taken = (names[from!] ??= new Set())
    for (const name of list!.split(',').map((n) => n.trim())) if (name && !name.startsWith('type ')) taken.add(name)
  }
  const own: Record<string, string> = {
    app: "{ on(name, run) { globalThis.standInRestart.on[name] = run }, relaunch(how) { globalThis.standInRestart.again.push('relaunch'); globalThis.standInRestart.args = how.args }, quit() { globalThis.standInRestart.again.push('quit') } }",
    powerMonitor: '{ on() {} }',
    ptys: 'new Map()',
    hookSetup: '{}',
    leaveAll: "() => { globalThis.standInRestart.did.push('left') }",
    releaseAll: "() => { globalThis.standInRestart.did.push('released') }",
    stopMachineHostsAndWait: "async () => { globalThis.standInRestart.did.push('others stopped') }",
    ipcMain: '{ on() {}, handle() {} }',
    hiddenWindow: 'true',
    openWindows: "() => [{ win: { isDestroyed: () => false }, hasFileEdits: globalThis.standInRestart.edits }]",
    allPagesWithDrafts: '() => null',
    endPseudoconsoles: 'async () => {}',
  }
  return Object.fromEntries(Object.entries(names).map(([from, taken]) => [from, [...taken].map((n) => `export const ${n} = ${own[n] ?? '() => undefined'}`).join('\n')]))
}

loadAsBuilt({
  ...standInsForQuit(),
  '../sessionHost': `
    const at = globalThis.standInRestart
    export const sessionHostOutlivesUpdate = () => at.hostOutlives
    export const leaveSessionHost = async () => at.sessionsGo('left')
    export const stopSessionHostAndWait = async () => at.sessionsGo('stopped')`,
  '../sessionMail': 'export const keepMailForNextStart = () => {}',
  '../updateAloneHere': 'export const startUpdateAlone = () => {}',
  '../updater': `
    export const updateReady = () => true
    export const readyToInstall = async () => globalThis.standInRestart.installable
    export const restartToUpdate = () => { globalThis.standInRestart.restarts++; return globalThis.standInRestart.begins ? null : '99.0.0' }
    export const checkForUpdates = () => {}, downloadUpdate = () => {}, setInstallOnQuit = () => {}, setUpdateChannel = () => {}
    export const setUpdateFolder = () => {}, setUpdateMode = () => {}, updateStatus = () => null`,
})
const { hostState, quitState, quitAfterFileSaves, registerQuitCleanup, restartOnceEnded, startAgain } = await import('./main/quit.ts')
const { registerUpdateIpc } = await import('./main/ipc/updateIpc.ts')
const { delegated, notePrompt, noteState, noteStatus, startAttention } = await import('./main/attention.ts')

const asked = new Map<string, () => void>()
registerUpdateIpc({ on: (name: string, listener: () => void) => asked.set(name, listener), handle: () => {} } as never, {
  quitAfterFileSaves, restartOnceEnded, hostStays: () => { hostState.left = true }, farHostsStay: () => { hostState.farHostsStay = true }, startAgain, HOST_END_WAIT_MS: 1,
})
const settled = () => new Promise((done) => setTimeout(done, 20))

startAttention({ looking: () => false, notify: () => {}, sound: () => {}, changed: () => {}, language: () => 'en', leaving: () => quitState.agreed })
noteState({ sessions: [{ id: 'stopped', vendor: 'claude' }, { id: 'ended', vendor: 'claude' }], settings: {} })

test('a restart to update that is declined is no quitting: a session that ends then has ended', async () => {
  app.edits = true
  Object.assign(globalThis, { oyakataTestMainSayNo: true })
  asked.get('update:restart')!()
  await settled()
  assert.equal(quitState.agreed, false)
  assert.equal(app.restarts, 0)
  notePrompt('ended', 'composer')
  noteStatus('ended', 'working', 'exited')
  assert.equal(delegated.pendingIds().includes('ended'), false)
  app.edits = false
  Object.assign(globalThis, { oyakataTestMainSayNo: false })
})

test('an update that cannot be installed leaves the app as it is, and can be asked for again', async () => {
  app.installable = false
  app.restarts = 0
  let gone = 0
  app.sessionsGo = () => { gone++ }
  asked.get('update:restart')!()
  await settled()
  assert.deepEqual([quitState.agreed, gone, app.restarts], [false, 0, 0])
  app.installable = true
  asked.get('update:restart')!()
  // Pressed twice, it restarts once.
  asked.get('update:restart')!()
  await settled()
  assert.equal(app.restarts, 1)
})

for (const how of ['stopped', 'left'] as const) {
  test(`restarting to update is agreed to before the sessions are ${how}, and keeps the turn it cuts off under way`, async () => {
    quitState.agreed = false
    app.hostOutlives = how === 'left'
    app.restarts = 0
    const seen: unknown[] = []
    app.sessionsGo = (went) => {
      seen.push([went, quitState.agreed, app.restarts])
      noteStatus('stopped', 'working', 'exited')
    }
    notePrompt('stopped', 'composer')
    asked.get('update:restart')!()
    await settled()
    assert.deepEqual(seen, [[how, true, 0]])
    assert.equal(app.restarts, 1)
    assert.ok(delegated.pendingIds().includes('stopped'))
  })
}

test('an installer that does not begin starts the app again once, which leaves the sessions where they are', async () => {
  delete process.env.APPIMAGE
  app.hostOutlives = true
  app.sessionsGo = () => {}
  const restart = async (begins: boolean) => {
    quitState.agreed = false
    app.begins = begins
    app.again.length = 0
    asked.get('update:restart')!()
    await settled()
    return app.again
  }
  assert.deepEqual(await restart(true), [])
  // Taken with nobody there: it comes back as after an update, with no window.
  process.env.OYAKATA_UPDATE_ALONE = '1'
  // What this start was for is not done again.
  const argv = process.argv
  process.argv = [argv[0]!, '--resume-claude', '00000000-0000-0000-0000-000000000000', 'some folder', '--enable-logging', '--updated', '--update-not-begun=98.0.0']
  assert.deepEqual(await restart(false), ['relaunch', 'quit'])
  assert.deepEqual(app.args, ['--enable-logging', '--update-not-begun=99.0.0', '--updated'])
  process.argv = argv
  delete process.env.OYAKATA_UPDATE_ALONE
  assert.deepEqual(await restart(false), [])

  // The quit that follows asks nothing, and is the one of a restart to update: nothing elsewhere stops.
  registerQuitCleanup(true, { flushing: () => null } as never)
  app.did.length = 0
  quitState.agreed = true
  for (let held = true; held;) {
    held = false
    app.on['before-quit']!({ preventDefault: () => { held = true } })
    await settled()
  }
  assert.deepEqual(app.did, ['left'])
})
