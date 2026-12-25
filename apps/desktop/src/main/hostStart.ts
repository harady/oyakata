// Where the session host's files go, and what it is started with.

import { app } from 'electron'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { initSessionHost } from './sessionHost'
import { electronRuntime } from './hostFiles'
import { productName } from './mainContext'

/**
 * Where the session host's copies go (see hostFiles.ts): for the app installed on Windows, beside
 * its other folders in the user's local app data, outside the installation folder; else (on macOS
 * and Linux, a development build, a test run) in the app's data folder.
 */
export const hostHome = (): string => localHome('host')

/** A folder of the app's own that is to stay on this computer: a Windows profile can take its data folder to others. */
export function localHome(name: string): string {
  const local = process.env.LOCALAPPDATA
  if (app.isPackaged && !process.env.OYAKATA_USER_DATA && process.platform === 'win32' && local) return join(local, productName, name)
  return join(app.getPath('userData'), name)
}

/** The terminal library's folder, as it is on disk (an installed app keeps it beside its archive, unpacked). */
function ptyFolder(): string {
  const dir = dirname(require.resolve('node-pty/package.json'))
  const unpacked = dir.replace(/\.asar([\\/])/, '.asar.unpacked$1')
  return unpacked !== dir && existsSync(unpacked) ? unpacked : dir
}

/** Tells the app's side of the host what to start it with. */
export function setUpSessionHost(): void {
  initSessionHost({
    dataDir: app.getPath('userData'),
    script: process.env.OYAKATA_HOST_SCRIPT || join(__dirname, 'host.js'),
    runtime: process.env.OYAKATA_HOST_RUNTIME === '0' ? null : electronRuntime(process.execPath, process.versions.electron),
    home: hostHome(),
    ptyDir: ptyFolder(),
    linkRuntime: !app.isPackaged,
    installed: app.isPackaged || process.env.OYAKATA_HOST_AS_INSTALLED === '1',
  })
}
