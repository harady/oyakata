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
  // Builds compared side by side each run from one program file, and a development build links that file
  // into every data folder for its session host. Linked and unlinked again and again, it can come to be
  // read from the disk at every start on Windows, which then takes two to four times as long, for one of
  // the builds only. So the host runs from the program itself here, and nothing links it.
  if (process.env.OYAKATA_PERF_APP_DIR && !unpacked) env.OYAKATA_HOST_RUNTIME = '0'
  return {
    executablePath: unpacked || createRequire(join(targetDir, 'package.json'))('electron'),
    args: unpacked ? [] : [targetDir],
    env,
  }
}
