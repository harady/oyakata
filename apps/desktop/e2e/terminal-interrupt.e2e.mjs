// End-to-end check of Ctrl+C in a terminal: with nothing selected it stops the running command. With
// text selected it copies the text and the command goes on, on Windows, as terminals there do; on
// macOS and Linux Ctrl+C stops the command then too. Tried on Windows in PowerShell, Command Prompt
// and, where a distribution is installed, WSL, elsewhere in sh, each as the shell of a Shell session.
//
//   pnpm build && node e2e/terminal-interrupt.e2e.mjs
//
// Runs hidden like the other checks. The command never ends itself: a ping of this computer on
// Windows, elsewhere a loop that prints the same words (a machine may not let ping run).

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const windows = process.platform === 'win32'
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 15_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(200)
  }
  return false
}

/**
 * An installed distribution a person works in: not one of Docker's (though one may be the default),
 * and past its first start, which asks for a user name and would take what this check types.
 */
const wslDistribution = () => {
  const wsl = (args, timeout) => execFileSync('wsl.exe', args, { windowsHide: true, timeout, stdio: ['ignore', 'pipe', 'ignore'] })
  const setUp = (name) => {
    try {
      // The first user made there. Run directly, so the first-start questions are not asked.
      wsl(['-d', name, '-e', 'getent', 'passwd', '1000'], 30_000)
      return true
    } catch {
      return false
    }
  }
  try {
    // The list is UTF-16 on some Windows builds.
    return wsl(['--list', '--quiet'], 10_000)
      .toString().replaceAll('\0', '').split(/\r?\n/).map((line) => line.trim()).find((name) => name && !name.startsWith('docker-') && setUp(name))
  } catch {
    return undefined
  }
}
const distribution = windows ? wslDistribution() : undefined

/** `sum(41)` prints 41001, which the typed line itself does not hold. */
const shells = windows ? [
  { name: 'PowerShell', shell: '', ping: 'ping -t 127.0.0.1', sum: (n) => `${n}000+1` },
  { name: 'Command Prompt', shell: 'cmd.exe', ping: 'ping -t 127.0.0.1', sum: (n) => `set /a ${n}000+1` },
  { name: 'WSL', shell: `wsl.exe -d ${distribution}`, ping: 'ping 127.0.0.1', sum: (n) => `echo $((${n}000+1))` },
] : [
  { name: 'sh', shell: '/bin/sh', ping: 'while :; do echo reply ttl=64; sleep 1; done', sum: (n) => `echo $((${n}000+1))` },
]

for (const { name, shell, ping, sum } of shells) {
  if (name === 'WSL' && !distribution) {
    console.log('skipped in part: WSL (no distribution set up)')
    continue
  }
  const userData = tempFolder()
  const work = join(userData, 'work')
  mkdirSync(work)
  writeFileSync(
    join(userData, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      settings: shell ? { shell } : {},
      sessions: [{ id: 's_work', vendor: 'shell', cwd: work, title: 'Work', createdAt: 1 }],
      workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_work' } }],
      activeWorkbenchId: 'wb',
    }),
  )
  const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
  try {
    const page = await app.firstWindow({ timeout: 20_000 })
    const term = page.locator('.pane .xterm').first()
    await term.waitFor({ timeout: 20_000 })
    const rows = page.locator('.pane .xterm-rows > div')
    // Not the line typed, which holds the words too in sh.
    const replies = rows.filter({ hasText: windows ? /ttl=/i : /^reply ttl=64\s*$/ })
    const text = async () => (await rows.allTextContents()).join('\n')
    const drawn = () => page.evaluate(() => document.querySelector('.pane .xterm-selection')?.children.length ?? 0)
    const type = async (line) => {
      await page.keyboard.type(line)
      await page.keyboard.press('Enter')
    }
    check(`${name}: the shell started`, await until(async () => /\S/.test(await text()), 30_000))
    await sleep(2000)
    await term.click()
    await type(ping)
    check(`${name}: the command runs`, await until(async () => (await replies.count()) >= 2, 20_000), (await text()).slice(-200))

    const row = await replies.first().boundingBox()
    await page.mouse.move(row.x + 1, row.y + row.height / 2)
    await page.mouse.down()
    await page.mouse.move(row.x + row.width - 2, row.y + row.height / 2, { steps: 6 })
    await page.mouse.up()
    check(`${name}: a line of the output is selected`, await until(async () => (await drawn()) > 0, 3000))
    await page.keyboard.press('Control+c')
    const copied = () => app.evaluate(() => globalThis.oyakataTestClipboard ?? '')
    // The sum's answer is not in the line typed: seen only once the shell reads again.
    const stops = async (words, thousands) => {
      await sleep(1500)
      await type(sum(thousands))
      check(`${name}: ${words}`, await until(async () => (await text()).includes(`${thousands}001`), 8000), (await text()).slice(-300))
    }
    if (windows) {
      check(`${name}: Ctrl+C with a selection copies it`, await until(async () => /ttl=/i.test(await copied()), 3000), await copied())
      check(`${name}: and the selection goes`, await until(async () => (await drawn()) === 0, 3000))
      const before = await replies.count()
      check(`${name}: and the command goes on`, await until(async () => (await replies.count()) > before, 8000), (await text()).slice(-200))
    } else {
      await stops('Ctrl+C with a selection stops the command', 42)
      check(`${name}: and copies nothing`, !/ttl=/i.test(await copied()), await copied())
      const before = await replies.count()
      await type(ping)
      check(`${name}: the command runs again`, await until(async () => (await replies.count()) >= before + 2, 20_000), (await text()).slice(-200))
      check(`${name}: with nothing selected`, (await drawn()) === 0)
    }

    await page.keyboard.press('Control+c')
    await stops('Ctrl+C with nothing selected stops the command', 41)
  } finally {
    await app.close().catch(() => {})
    await sleep(1000)
  }
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
