// Started again because an installer did not begin, the app says so also with updates turned off: it
// looks for that one version once more and downloads it. electron and electron-updater are stand-ins.

import { strict as assert } from 'node:assert'
import { mock, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

const did: string[] = []
const events: Record<string, (info: { version: string }) => void> = {}
Object.assign(globalThis, { standInUpdates: { did, events } })
process.argv.push('--update-not-begun=99.0.0')

loadAsBuilt({
  electron: `export const app = { isPackaged: true, on() {}, getVersion: () => '1.0.0', getAppPath: () => '.', getPath: () => '.' }
    export const autoUpdater = { on() {} }, net = {}, powerMonitor = { on() {} }`,
  'electron-updater': `const at = globalThis.standInUpdates
    export const autoUpdater = {
      on(name, run) { at.events[name] = run },
      setFeedURL() {},
      async checkForUpdates() { at.did.push('check'); at.events['update-available']({ version: '99.0.0' }); return { isUpdateAvailable: true, updateInfo: { version: '99.0.0' } } },
      async downloadUpdate() { at.did.push('download'); at.events['update-downloaded']({ version: '99.0.0' }) },
    }
    export default { autoUpdater }`,
})
const { startUpdater, stopUpdater, checkForUpdates, updateStatus } = await import('./main/updater.ts')

test('with updates off, an installer that did not begin is still told of', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  startUpdater(() => {}, undefined, true, 'stable', 'off')
  mock.timers.tick(60_000)
  mock.timers.reset()
  for (let i = 0; i < 100 && updateStatus().kind !== 'ready'; i++) await new Promise((done) => setTimeout(done, 20))
  assert.deepEqual(did, ['check', 'download'])
  assert.partialDeepStrictEqual(updateStatus(), { kind: 'ready', version: '99.0.0', notBegun: true })
  // Once only: off stays off after it.
  await checkForUpdates(true)
  assert.deepEqual(did, ['check', 'download'])
  stopUpdater()
})
