// Hidden terminal views go away while their shells keep running. The clock moves only
// in the renderer so the thirty-second and five-minute windows can be checked quickly.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const shell = join(userData, 'stand-in-shell.mjs')
writeFileSync(
  shell,
  `import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
process.stdout.write(Array.from({ length: 2000 }, (_, i) => 'line ' + i + ' ' + '0123456789'.repeat(7) + '\\r\\n').join(''))
process.stdout.write('ready ' + process.pid + '\\r\\n', () => writeFileSync('pid', String(process.pid)))
process.stdin.on('data', () => process.stdout.write('received input\\r\\n'))
setInterval(() => {
  if (!existsSync('command')) return
  const command = readFileSync('command', 'utf8')
  rmSync('command')
  if (command === 'exit') {
    process.stdout.write('last line from the shell\\r\\n', () => process.exit(7))
    return
  }
  if (command === 'clipboard') process.stdout.write('\\x1b]52;c;b2xkIHRleHQ=\\x07')
  process.stdout.write(command + ' from ' + process.pid + '\\r\\n')
}, 100)
`,
)
const sessions = Array.from({ length: 10 }, (_, i) => {
  const cwd = join(userData, `shell-${i}`)
  mkdirSync(cwd)
  return { id: `s_${i}`, title: `T${i}`, vendor: 'shell', cwd, createdAt: i + 1 }
})
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions,
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_0', tabs: sessions.map((s) => s.id) } }],
    activeWorkbenchId: 'wb',
    settings: { shell: `"${process.execPath}" "${shell}"` },
  }),
)

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.clock.install()
  const client = await page.context().newCDPSession(page)
  const views = () => page.locator('.xterm').count()
  const textHas = (text) => page.locator('.pane .xterm-rows').getByText(text, { exact: false }).first().waitFor({ timeout: 10_000 })
  const select = (i) => page.locator('.pane .tab').getByText(`T${i}`, { exact: true }).click()
  const command = (i, text) => writeFileSync(join(sessions[i].cwd, 'command'), text)
  const pidFile = (s) => join(s.cwd, 'pid')
  const measure = async () => {
    await client.send('HeapProfiler.collectGarbage')
    const { usedSize, backingStorageSize } = await client.send('Runtime.getHeapUsage')
    const workingSet = await app.evaluate(({ app, BrowserWindow }) => {
      const renderer = BrowserWindow.getAllWindows()[0].webContents.getOSProcessId()
      return app.getAppMetrics().find((m) => m.pid === renderer)?.memory.workingSetSize ?? 0
    })
    return { heapAndBackingMiB: ((usedSize + backingStorageSize) / 1024 ** 2).toFixed(1), workingSetMiB: (workingSet / 1024).toFixed(1) }
  }

  await textHas('ready ')
  const startDeadline = Date.now() + 20_000
  while (Date.now() < startDeadline && !sessions.every((s) => existsSync(pidFile(s)))) {
    await new Promise((done) => setTimeout(done, 100))
  }
  const pids = sessions.map((s) => readFileSync(pidFile(s), 'utf8'))

  command(0, 'clipboard')
  await textHas(`clipboard from ${pids[0]}`)
  for (let i = 1; i <= 8; i++) {
    await select(i)
    await textHas(`ready ${pids[i]}`)
  }
  assert.equal(await views(), 10, 'all of the views are still warm on a quick switch')
  const before = await measure()

  await page.clock.fastForward(31_000)
  assert.equal(await views(), 7, 'keep the visible view and the six most recently shown hidden views')
  assert.equal(await page.locator('.sidebar .session', { hasText: 'T0' }).locator('.status').getAttribute('title'), 'Idle')
  const after = await measure()
  console.log('Renderer memory with ten views, then seven', { before, after })

  // A terminal can still produce output and end after its view was released.
  command(0, 'printed while hidden')
  // Printed before its view is asked for again: the replay is held back below, and what a shell printed
  // after the replay was taken would reach the page ahead of it, which the app's own order never does.
  const printDeadline = Date.now() + 10_000
  while (Date.now() < printDeadline && existsSync(join(sessions[0].cwd, 'command'))) {
    await new Promise((done) => setTimeout(done, 20))
  }
  assert.equal(existsSync(join(sessions[0].cwd, 'command')), false, 'the hidden shell took its command')
  command(1, 'exit')
  await page.locator('.sidebar .session', { hasText: 'T1' }).locator('.status[title="Exited"]').waitFor({ state: 'attached' })
  await page.evaluate(() => window.oyakata.copyText('newer clipboard contents'))

  // Delay the replay to give input a deterministic window before the output arrives.
  await app.evaluate(({ BrowserWindow, ipcMain }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    const originalSend = contents.send
    const seen = []
    ipcMain.on('pty:write', (_event, id, data) => { if (id === 's_0') seen.push(data) })
    globalThis.oyakataReplayInput = seen
    contents.send = function (channel, ...args) {
      if (channel === 'pty:data' && args[0] === 's_0' && args[2]) {
        contents.send = originalSend
        // Asking for the cursor position normally makes xterm write an answer to the terminal.
        globalThis.oyakataResumeReplay = () => originalSend.call(contents, channel, args[0], args[1] + '\x1b[6n', true)
      } else {
        originalSend.call(contents, channel, ...args)
      }
    }
  })
  await select(0)
  await page.locator('.pane .xterm-helper-textarea').focus()
  await page.keyboard.type('a')
  await app.evaluate(async () => {
    const timeout = Date.now() + 5_000
    while (!globalThis.oyakataResumeReplay && Date.now() < timeout) await new Promise(resolve => setTimeout(resolve, 20))
    globalThis.oyakataResumeReplay()
  })
  await textHas(`printed while hidden from ${pids[0]}`)
  assert.equal(await page.locator('.pane .xterm-rows').getByText(`printed while hidden from ${pids[0]}`).count(), 1)
  assert.equal(await app.evaluate(() => globalThis.oyakataTestClipboard), 'newer clipboard contents', 'replay must not copy again')
  await page.locator('.pane .xterm').click()
  await page.keyboard.type('b')
  await page.keyboard.press('Enter')
  await textHas('received input')
  assert.deepEqual(await app.evaluate(() => globalThis.oyakataReplayInput), ['a', 'b', '\r'], 'keep real input in order without sending the answer to replayed output')
  assert.equal(readFileSync(pidFile(sessions[0]), 'utf8'), pids[0], 'the process did not restart')

  await select(1)
  await textHas('last line from the shell')
  await textHas('process exited with code 7')
  assert.equal(readFileSync(pidFile(sessions[1]), 'utf8'), pids[1], 'showing an exited terminal does not restart it')

  await page.clock.fastForward(5 * 60_000 + 1_000)
  assert.equal(await views(), 1, 'recent views are eventually released too')
  console.log('Passed terminal view release and replay checks')
} finally {
  await app.close().catch(() => {})
}
