// End-to-end check that a half-written message is not lost when the app ends without quitting. The
// app is killed a moment after the words were typed, as a crash or a power cut ends it; and right
// after Windows says it is shutting down (the message it sends each window, sent to this app's
// alone), when the app is ended without being told that it quits.
// Opened again, the box holds the words each time, and a message sent just before is not back in it.
//
//   pnpm build && node e2e/draft-through-crash.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. Claude Code is a stand-in that takes messages and answers nothing.

import { strict as assert } from 'node:assert'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await test()) return true
  return false
}
const userData = tempFolder('draft-crash-')
const work = join(userData, 'work')
mkdirSync(work)
const script = join(userData, 'stand-in.mjs')
const got = join(userData, 'got')
writeFileSync(got, '')
writeFileSync(script, `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
const out = (o) => process.stdout.write(JSON.stringify({ session_id: 'stand-in', ...o }) + '\\n')
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type === 'user') appendFileSync(${JSON.stringify(got)}, JSON.stringify(m.message.content) + '\\n')
  }
})
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: 's-chat', tabs: ['s-chat'] } }],
  sessions: [{ id: 's-chat', vendor: 'claude', cwd: work, title: 'Chat', createdAt: 1, view: 'chat', chatOnly: true, launch: { permission: 'default' }, chosenPermission: 'default' }],
  settings: { commands: { claude: `node '${script}'` } },
}))

// Started here and driven over its debugging port: the driver that starts an app does not take it
// being killed and started again on the same folder.
let nextPort = 9500 + Math.floor(Math.random() * 400)
const launch = async () => {
  const port = nextPort++
  const main = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${port}`], {
    env: {
      ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
      OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: join(userData, 'claude-config'),
    },
    stdio: 'ignore',
  })
  let browser = null
  let page = null
  await until(async () => !!(browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)))
  await until(() => (page = browser?.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html')) ?? null))
  const box = page.locator('.chat[data-session-id="s-chat"] .composer textarea')
  await box.waitFor({ timeout: 30_000 })
  return { main, browser, page, box }
}
const ended = ({ main }) => until(() => main.exitCode !== null || main.signalCode !== null)
/** Ends the app at once, with nothing said to it. */
const kill = async (app) => {
  app.main.kill('SIGKILL')
  await ended(app)
  void app.browser.close().catch(() => {})
}
/** Tells the app's windows what Windows tells every window as it shuts down (WM_ENDSESSION); how many were told. */
const sayShuttingDown = (pid) => {
  const file = join(userData, 'end-session.ps1')
  writeFileSync(file, `Add-Type @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class SessionEnd {
  delegate bool Each(IntPtr window, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr w, IntPtr l, uint flags, uint wait, out IntPtr result);
  public static string Tell(uint of) {
    var windows = new List<IntPtr>(); IntPtr result;
    EnumWindows((window, l) => { uint pid; GetWindowThreadProcessId(window, out pid); if (pid == of) windows.Add(window); return true; }, IntPtr.Zero);
    foreach (var window in windows) SendMessageTimeout(window, 0x16, (IntPtr)1, IntPtr.Zero, 2, 5000, out result);
    return windows.Count.ToString();
  }
}
"@
[SessionEnd]::Tell([uint32]${pid})
`)
  return Number(spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8', windowsHide: true, timeout: 60_000 }).stdout.trim())
}

let app = await launch()
try {
  await app.box.fill('What I was writing')
  await sleep(2500)
  await kill(app)
  app = await launch()
  assert.equal(await app.box.inputValue(), 'What I was writing', 'the words typed a moment before a crash are in the box again')
  console.log('PASS a half-written message is there after a crash')

  // The box takes no key until the agent runs again, and press() does not wait for that.
  assert.ok(await until(() => app.box.isEnabled()), 'the agent runs again')
  await app.box.press('Enter')
  await until(() => readFileSync(got, 'utf8').includes('What I was writing'))
  assert.match(readFileSync(got, 'utf8'), /What I was writing/, 'the message reaches the agent')
  await sleep(2500)
  await kill(app)
  app = await launch()
  assert.equal(await app.box.inputValue(), '', 'a message sent before a crash is not in the box again, to be sent twice')
  console.log('PASS a message sent is not back in the box after a crash')

  if (process.platform === 'win32') {
    await app.box.fill('And one more thing')
    await sleep(2500)
    const written = () => statSync(join(userData, 'state.json')).mtimeMs
    const before = written()
    assert.ok(sayShuttingDown(app.main.pid) > 0, 'the windows of the app are told')
    assert.ok(written() > before, 'told, the app writes its state at once, as it is not told that it quits')
    await kill(app)
    app = await launch()
    assert.equal(await app.box.inputValue(), 'And one more thing', 'the words typed as Windows shuts down are in the box again')
    console.log('PASS a half-written message is there after Windows shut down')
  }
} finally {
  void app.page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  await ended(app)
  void app.browser.close().catch(() => {})
}
console.log('draft-through-crash: ok')
process.exit(0)
