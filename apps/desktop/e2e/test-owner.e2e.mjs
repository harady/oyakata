// Keep the driver connected while the check that owns the app is killed. This
// makes the app's exit independent of Playwright closing its own connection.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { alive, tempFolder } from './testData.mjs'

const file = fileURLToPath(import.meta.url)
if (process.argv.includes('--owner')) {
  tempFolder()
  process.send(process.env.OYAKATA_E2E_OWNER_PORT)
  process.on('message', () => {}) // Remain alive until killed by the driver.
} else {
  const userData = tempFolder()
  const appDir = resolve(dirname(file), '..')
  const owner = fork(file, ['--owner'], {
    env: { ...process.env, TEMP: userData, TMP: userData, TMPDIR: userData },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    windowsHide: true,
  })
  const stopped = once(owner, 'exit')
  let app
  try {
    const [port] = await Promise.race([
      once(owner, 'message', { signal: AbortSignal.timeout(30_000) }),
      stopped.then(() => { throw new Error('The owner exited before reporting its port') }),
    ])
    assert.ok(port)
    app = await electron.launch({
      executablePath: createRequire(join(appDir, 'package.json'))('electron'),
      args: [appDir],
      env: { ...process.env, OYAKATA_HIDDEN: '1', OYAKATA_USER_DATA: userData, OYAKATA_E2E_OWNER_PORT: port },
    })
    const page = await app.firstWindow()
    await page.waitForSelector('.sidebar')
    const processes = await app.evaluate(({ app, BrowserWindow }) => [
      ...new Set([process.pid, BrowserWindow.getAllWindows()[0].webContents.getOSProcessId(), ...app.getAppMetrics().map(({ pid }) => pid)]),
    ])
    assert.ok(processes.length > 1 && processes.every(alive))
    const gone = once(app.process(), 'exit', { signal: AbortSignal.timeout(20_000) })
    assert.ok(owner.kill('SIGKILL'))
    const [code] = await gone
    assert.equal(code, 0, 'the hidden app completed normal shutdown')
    const deadline = performance.now() + 5_000
    while (processes.some(alive) && performance.now() < deadline) await delay(100)
    assert.deepEqual(processes.filter(alive), [], 'Electron and its helpers all exited')
    console.log(`PASS 0 of ${processes.length} Electron processes remain after their check is killed`)
  } finally {
    if (!owner.killed) owner.kill('SIGKILL')
    await stopped
    await app?.close().catch(() => {})
  }
}
