// Keep the driver connected while the check that owns the app is killed. This
// makes the app's exit independent of Playwright closing its own connection.
import assert from 'node:assert/strict'
import { fork, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { alive, rootArgs, tempFolder } from './testData.mjs'

const file = fileURLToPath(import.meta.url)
if (process.argv.includes('--owner')) {
  tempFolder()
  process.send({ port: process.env.OYAKATA_E2E_OWNER_PORT, id: process.env.OYAKATA_E2E_OWNER_ID })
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
    const [address] = await Promise.race([
      once(owner, 'message', { signal: AbortSignal.timeout(30_000) }),
      stopped.then(() => { throw new Error('The owner exited before reporting its port') }),
    ])
    assert.ok(address.port && address.id)
    const executablePath = createRequire(join(appDir, 'package.json'))('electron')
    const env = {
      ...process.env, OYAKATA_HIDDEN: '1', OYAKATA_USER_DATA: userData,
      OYAKATA_E2E_OWNER_PORT: address.port, OYAKATA_E2E_OWNER_ID: address.id,
    }
    app = await electron.launch({
      executablePath,
      args: [appDir],
      env,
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

    // The original check is already gone before Electron starts this time. Hold
    // the same port open without identifying as the check or closing the connection.
    await stopped
    const other = createServer()
    other.listen(Number(address.port), '127.0.0.1')
    await once(other, 'listening')
    try {
      for (const reply of ['another check', '']) {
        let connection
        other.once('connection', (socket) => {
          connection = socket
          socket.on('error', () => {})
          if (reply) socket.write(reply)
        })
        const child = spawn(executablePath, [...rootArgs, appDir], { env, stdio: 'ignore', windowsHide: true })
        const exited = once(child, 'exit')
        try {
          const [status] = await once(child, 'exit', { signal: AbortSignal.timeout(25_000) })
          assert.ok(connection, 'the app reached the replacement listener')
          assert.equal(status, 0)
          console.log(`PASS the app exits when a replacement listener ${reply ? 'identifies as another check' : 'stays silent'}`)
        } finally {
          if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
          await exited
          connection?.destroy()
        }
      }
    } finally {
      other.close()
    }
  } finally {
    if (!owner.killed) owner.kill('SIGKILL')
    await stopped
    await app?.close().catch(() => {})
  }
}
