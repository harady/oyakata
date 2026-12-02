import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

/** Both performance fixtures drive the same build, with no access to its usual state. */
export function perfTarget(appDir, userData) {
  const unpacked = process.env.OYAKATA_PERF_UNPACKED_EXE
  const targetDir = process.env.OYAKATA_PERF_APP_DIR || appDir
  const env = { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0' }
  if (unpacked && process.platform === 'win32') {
    env.LOCALAPPDATA = join(userData, 'local-app-data')
    mkdirSync(env.LOCALAPPDATA)
  }
  return {
    executablePath: unpacked || createRequire(join(targetDir, 'package.json'))('electron'),
    args: unpacked ? [] : [targetDir],
    env,
  }
}
