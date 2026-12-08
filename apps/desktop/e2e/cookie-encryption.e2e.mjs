// The app as packed stores its cookies (the built-in browser's sign-ins to sites) encrypted, with a
// key the system keeps for the person (`enableCookieEncryption` in electron-builder.yml). A cookie
// an earlier version stored as written is still there after the update, and one stored now is not
// on disk as written.
//
//   pnpm build && node e2e/cookie-encryption.e2e.mjs
//
// The other checks run Electron as installed, which leaves cookies as written. This one copies it
// and sets the switch on the copy, as packing does, then runs the app's build on one data folder:
// with Electron as installed (the version before), then twice with the copy (this version, and
// after a restart).
//
// Windows only: on macOS the key is in the keychain, which asks the person before an app it has not
// seen signed reads it, and on Linux in the desktop's store of secrets, which may ask to be unlocked.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { cpSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

if (process.platform !== 'win32') {
  console.log('skipped: Windows only')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const fromApp = createRequire(join(appDir, 'package.json'))
const electronPath = fromApp('electron')
// The same code that sets the switches as electron-builder packs the app.
const fuses = createRequire(createRequire(fromApp.resolve('electron-builder')).resolve('app-builder-lib'))('@electron/fuses')

// Packed with the switch on. Turned off after a release, every cookie stored since would be unreadable.
const packing = fromApp('js-yaml').load(readFileSync(join(appDir, 'electron-builder.yml'), 'utf8'))
assert.equal(packing.electronFuses?.enableCookieEncryption, true, 'the packed app stores its cookies encrypted')

const userData = tempFolder('cookie-encryption-')
writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2, chosenPermissions: true, sessions: [], workbenches: [] }))

// Electron with the switch on, as packed (a switch that is on holds the character 1).
const copy = join(userData, 'electron')
cpSync(dirname(electronPath), copy, { recursive: true })
const encrypting = join(copy, basename(electronPath))
await fuses.flipFuses(encrypting, { version: fuses.FuseVersion.V1, [fuses.FuseV1Options.EnableCookieEncryption]: true })
const wire = await fuses.getCurrentFuseWire(encrypting)
assert.equal(wire[fuses.FuseV1Options.EnableCookieEncryption], '1'.charCodeAt(0), 'the copy of Electron encrypts cookies')

const site = 'https://sign-in.example.test/'
/**
 * Runs the app with this Electron, stores the cookie given (if any) in the built-in browser's
 * session, and returns that session's cookies for the site, by name.
 */
async function visit(executablePath, setting) {
  const app = await electron.launch({ executablePath, args: [appDir], env: {
    ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '',
  } })
  try {
    await app.firstWindow()
    return await app.evaluate(async ({ session }, { site, setting }) => {
      const cookies = session.fromPartition('persist:oyakata-browser').cookies
      if (setting) {
        const expirationDate = Math.floor(Date.now() / 1000) + 30 * 24 * 3600
        await cookies.set({ url: site, ...setting, secure: true, httpOnly: true, expirationDate })
        await cookies.flushStore()
      }
      return Object.fromEntries((await cookies.get({ url: site })).map((c) => [c.name, c.value]))
    }, { site, setting })
  } finally {
    await closeApp(app, executablePath === electronPath ? 'the version before' : 'this version')
  }
}
/** The built-in browser's store of cookies as on disk, with its journal. */
function stored() {
  const folder = join(userData, 'Partitions', 'oyakata-browser', 'Network')
  return Buffer.concat(readdirSync(folder).filter((name) => name.startsWith('Cookies')).map((name) => readFileSync(join(folder, name))))
}

const before = `before-${randomUUID()}`
const now = `now-${randomUUID()}`
assert.deepEqual(await visit(electronPath, { name: 'signin', value: before }), { signin: before })
// Else the checks below would prove nothing.
assert(stored().includes(before), 'the version before stores a cookie as written')

assert.deepEqual(await visit(encrypting, { name: 'fresh', value: now }), { signin: before, fresh: now },
  'a cookie the version before stored is still there after the update, beside one stored now')
assert(!stored().includes(now), 'a cookie stored now is not on disk as written')

assert.deepEqual(await visit(encrypting, null), { signin: before, fresh: now }, 'both are read after a restart')
console.log('Cookies stored before the update were kept, and those stored since are encrypted on disk.')
