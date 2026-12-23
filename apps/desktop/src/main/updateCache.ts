// What the updater keeps of the installers it downloaded. electron-updater leaves the installer in its
// cache folder (`pending/<installer>`, and a copy `installer.exe` it runs from) after the update is
// installed, and does not remove it before the next update replaces it: about 240 MB of an installer
// for a version that is already in use. This removes them once the app runs that version or a later one.
// The block map (`current.blockmap`) stays, as the next update downloads only what changed with it.

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { newerVersion } from '@oyakata/core'
import { removeFolderSync } from './removeFolder.ts'

/** The folder's name, as `updaterCacheDirName` in app-update.yml says. */
export const UPDATER_CACHE_NAME = 'oyakata-updater'

/** Where electron-updater keeps it on this system (the same places as its own `getAppCacheDir`). */
export function updateCacheFolder(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const base =
    platform === 'win32' ? (env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'))
    : platform === 'darwin' ? join(home, 'Library', 'Caches')
    : (env.XDG_CACHE_HOME ?? join(home, '.cache'))
  return join(base, UPDATER_CACHE_NAME)
}

/** The version in an installer's file name (`Oyakata-Setup-0.1.28.exe`, `Oyakata-0.1.28-amd64.deb`), if it has one. */
export function versionOfInstaller(fileName: string): string | null {
  return /(\d+\.\d+\.\d+)/.exec(fileName)?.[1] ?? null
}

/**
 * Removes the downloaded installer and its copy when what was downloaded is the version running, or an
 * earlier one. A later version stays, as it is the update waiting to be installed. Answers whether it
 * removed. A file still in use is left for the next start.
 */
export function pruneUpdateCache(cache: string, running: string): boolean {
  let fileName: unknown
  try {
    fileName = (JSON.parse(readFileSync(join(cache, 'pending', 'update-info.json'), 'utf8')) as { fileName?: unknown }).fileName
  } catch {
    return false
  }
  const version = typeof fileName === 'string' ? versionOfInstaller(fileName) : null
  if (!version || newerVersion(running, version)) return false
  let removed = false
  for (const path of [join(cache, 'pending'), join(cache, 'installer.exe')]) {
    if (!existsSync(path)) continue
    try {
      removeFolderSync(path, 2)
      removed = true
    } catch {
      // In use (the installer is running); the next start tries again.
    }
  }
  return removed
}
