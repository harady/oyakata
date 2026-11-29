// End-to-end check of the session host: the sessions' terminals run in a process of their own
// (src/host/index.ts), which says where it is in the data folder, goes when the app goes, and,
// if it stops, takes its terminals with it (they show as ended) and is started again for the
// next one. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/host.e2e.mjs
//
// Runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = mkdtempSync(join(tmpdir(), 'oyakata-e2e-'))
const work = join(userData, 'work')
mkdirSync(work)
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_one', vendor: 'shell', cwd: work, title: 'One', createdAt: 1 },
      { id: 's_two', vendor: 'shell', cwd: work, title: 'Two', createdAt: 2 },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_one', tabs: ['s_one', 's_two'] } }],
    activeWorkbenchId: 'wb_main',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const infoFile = join(userData, 'session-host.json')
const hostInfo = () => {
  try {
    return JSON.parse(readFileSync(infoFile, 'utf8'))
  } catch {
    return null
  }
}
const until = async (test, ms = 15_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(200)
  }
  return false
}

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
let firstHost = null
let secondHost = null
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })
  const terminalText = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
  const waitForText = (pattern, ms = 20_000) => until(async () => pattern.test(await terminalText()), ms)
  const run = async (command) => {
    await page.locator('.pane .xterm').click()
    await page.keyboard.type(command)
    await page.keyboard.press('Enter')
  }

  check('the host says where it is, in the data folder', await until(() => hostInfo()?.pid > 0), JSON.stringify(hostInfo()))
  firstHost = hostInfo()?.pid
  check('and runs', !!firstHost && alive(firstHost))

  // A terminal runs in it: the shell's parent process is the host.
  const parent =
    process.platform === 'win32'
      ? 'Write-Output ("PARENT=" + (Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId + "=END SELF=" + $PID + "=END")'
      : 'echo "PARENT=$PPID=END SELF=$$=END"'
  await waitForText(/\S/)
  await page.waitForTimeout(1500)
  await run(parent)
  check('a session’s shell runs in the host', await waitForText(new RegExp(`PARENT=${firstHost}=END`)), (await terminalText()).slice(-200))
  const shell = Number(/SELF=(\d+)=END/.exec(await terminalText())?.[1] ?? 0)

  // The host stops: its terminals end, and say so.
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(firstHost), '/F'], { stdio: 'ignore' })
  else process.kill(firstHost, 'SIGKILL')
  check('when the host stops, its sessions show as ended', await waitForText(/process exited/), (await terminalText()).slice(-200))
  check('and their processes do not run on', shell > 0 && (await until(() => !alive(shell), 10_000)), String(shell))

  // The next session starts a new host.
  await page.locator('.pane .tab', { hasText: 'Two' }).click()
  check('the next session starts a new host', await until(() => hostInfo()?.pid > 0 && hostInfo().pid !== firstHost), JSON.stringify(hostInfo()))
  secondHost = hostInfo()?.pid
  await waitForText(/\S/)
  await page.waitForTimeout(1500)
  await run(parent)
  check('and runs in it', await waitForText(new RegExp(`PARENT=${secondHost}=END`)), (await terminalText()).slice(-200))
} finally {
  await app.close()
  // The host goes with the app, and takes its note of where it was with it.
  check('the host goes when the app does', await until(() => !secondHost || !alive(secondHost), 10_000), String(secondHost))
  check('and its note goes too', await until(() => !existsSync(infoFile), 5_000))
  for (const pid of [firstHost, secondHost]) {
    if (pid && alive(pid)) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
      else process.kill(pid, 'SIGKILL')
    }
  }
  await sleep(500)
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
