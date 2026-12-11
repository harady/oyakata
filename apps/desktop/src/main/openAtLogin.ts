// Open at login (Settings > General): the system opens Oyakata as the person signs in, by its
// icon and with no window (see `openedAtLogin`), so the phone and scheduled tasks reach it after
// the computer restarts.
//
// The system keeps the setting, not the app's data: on Windows the user's Run list in the
// registry (Task Manager's startup apps), on macOS the user's login items. Turned off there, it
// shows off here too. Electron writes neither list on Linux, where closing the window quits
// anyway, so it is not offered there. A development build is not offered it either: what would
// open is Electron itself, without the app. A test run never writes the system's lists: it keeps
// the setting in memory.

import { app } from 'electron'
import { hiddenWindow } from './mainContext'

/** Given by the Run list's entry on Windows, so the app knows it was opened at login. */
export const OPENED_AT_LOGIN_ARG = '--opened-at-login'

const ON_THIS_SYSTEM = process.platform === 'win32' || process.platform === 'darwin'

let testSetting = false

/** The entry is compared by its command too (path and arguments), so both ask with the same arguments. */
const entry = () => (process.platform === 'win32' ? { args: [OPENED_AT_LOGIN_ARG] } : {})

/** Whether Oyakata opens at login; null where it cannot (Linux, a development build). */
export function openAtLogin(): boolean | null {
  if (!ON_THIS_SYSTEM) return null
  if (hiddenWindow) return testSetting
  if (!app.isPackaged) return null
  const settings = app.getLoginItemSettings(entry())
  // Windows: an entry turned off in Task Manager stays in the Run list, but does not open.
  return settings.openAtLogin && (process.platform !== 'win32' || settings.executableWillLaunchAtLogin)
}

/** Sets it; what the system has after (unchanged where it cannot). */
export function setOpenAtLogin(on: boolean): boolean | null {
  if (!ON_THIS_SYSTEM) return null
  if (hiddenWindow) {
    testSetting = on
    return testSetting
  }
  if (!app.isPackaged) return null
  try {
    app.setLoginItemSettings({ openAtLogin: on, ...entry() })
  } catch (err) {
    console.error('Could not change Open at login:', err)
  }
  return openAtLogin()
}

/** Whether the system opened the app as the person signed in (a test run gives the argument itself). */
export function openedAtLogin(argv: readonly string[]): boolean {
  if (argv.includes(OPENED_AT_LOGIN_ARG)) return true
  return process.platform === 'darwin' && app.isPackaged && app.getLoginItemSettings().wasOpenedAtLogin
}
