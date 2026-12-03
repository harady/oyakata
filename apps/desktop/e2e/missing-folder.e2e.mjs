// End-to-end check of sessions whose folder is not there (moved, renamed, on a drive that is
// not connected): they do not start in another folder; their pane says why, offers to choose
// the folder, and they start by themselves when the folder is back. Drives a build of the app
// with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. Every session is a plain shell, so no agent is started.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Whether something runs in this folder. On Windows a process's folder cannot be renamed while it
 * runs there; elsewhere it can, and each process's folder is read instead.
 */
function runsIn(folder) {
  if (process.platform === 'win32') {
    try {
      renameSync(folder, `${folder}-renamed`)
      renameSync(`${folder}-renamed`, folder)
      return false
    } catch {
      return true
    }
  }
  if (process.platform === 'darwin') {
    // No /proc: lsof lists each process's folder ("n" lines).
    const out = spawnSync('lsof', ['-a', '-d', 'cwd', '-Fn'], { encoding: 'utf8' }).stdout ?? ''
    return out.split('\n').some((l) => l === `n${folder}` || l.startsWith(`n${folder}/`))
  }
  for (const pid of readdirSync('/proc').filter((n) => /^\d+$/.test(n))) {
    try {
      const cwd = readlinkSync(`/proc/${pid}/cwd`)
      if (cwd === folder || cwd.startsWith(`${folder}/`)) return true
    } catch {
      // Ended, or not ours to read.
    }
  }
  return false
}
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// Two sessions whose folders are not there: one comes back, the other moved elsewhere.
const comesBack = join(userData, 'comes-back')
const movedAway = join(userData, 'moved-away')
const movedTo = join(userData, 'moved-to')
const archivedIn = join(userData, 'archived-in')
mkdirSync(movedTo)
const startLog = join(userData, 'shell-starts.txt')
const shellProbe = join(userData, 'shell-probe.mjs')
// Keep a record even if a shell starts briefly and exits before the process check.
writeFileSync(shellProbe, [
  "import { appendFileSync } from 'node:fs'",
  "const cwd = process.cwd()",
  "appendFileSync(" + JSON.stringify(startLog) + ", cwd + '\\n')",
  "process.stdout.write(cwd + '\\r\\n> ')",
  "process.stdin.resume()",
].join('\n'))
const startedFolders = () => existsSync(startLog) ? readFileSync(startLog, 'utf8').split('\n').filter(Boolean) : []
const now = Date.now()
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_back', vendor: 'shell', cwd: comesBack, title: 'Back', createdAt: now - 2000 },
      { id: 's_moved', vendor: 'shell', cwd: movedAway, title: 'Moved', createdAt: now - 1000 },
      // Archived, with its folder not there either: it must not start when the folder comes back.
      { id: 's_arch', vendor: 'shell', cwd: archivedIn, title: 'Archived', createdAt: now - 3000, archived: true },
    ],
    workbenches: [
      { id: 'wb_a', name: 'A', layout: { kind: 'pane', id: 'p_1', sessionId: 's_back' } },
      { id: 'wb_b', name: 'B', layout: { kind: 'pane', id: 'p_2', sessionId: 's_moved' } },
    ],
    activeWorkbenchId: 'wb_a',
    settings: { shell: `"${process.execPath}" "${shellProbe}"` },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
const until = async (fn, ms = 15_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await new Promise((r) => setTimeout(r, 250))
  }
  return false
}
const terminalText = (page) => page.evaluate(() => [...document.querySelectorAll('.pane-body:not(.hidden) .xterm-rows')].map((r) => r.textContent).join(' '))

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
const page = await app.firstWindow()
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}

try {
  // Its folder is not there: the pane says so, and nothing starts (in the home folder or anywhere).
  const gone = page.locator('.pane-gone')
  check('a session whose folder is not there says so in its pane', await gone.waitFor({ timeout: 20_000 }).then(() => true, () => false))
  check('it names the folder, and offers to choose it or remove the session', (await gone.innerText()).includes(comesBack) && (await gone.getByRole('button', { name: 'Choose the folder…' }).count()) === 1 && (await gone.getByRole('button', { name: 'Remove the session' }).count()) === 1)
  check('its row in the sidebar says the folder is missing', (await page.locator('.sidebar .session', { hasText: 'Back' }).innerText()).includes('Folder missing'))
  check('it is not started anywhere else', (await page.locator('.pane-body:not(.hidden)').count()) === 0 && startedFolders().length === 0)
  await shot('missing-folder-1.png')

  // Both folders come back. Give the app time to look for them while checking that the
  // unarchived session starts by itself.
  mkdirSync(archivedIn)
  const observeArchiveUntil = performance.now() + 8000
  mkdirSync(comesBack)
  const started = await until(async () => (await gone.count()) === 0 && (await terminalText(page)).includes('comes-back'), 30_000)
  check('when the folder is back, the session starts there by itself', started, (await terminalText(page)).slice(0, 200))

  // A folder that moved: choosing where it is now moves the session there, and starts it.
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, movedTo)
  await page.locator('section.side-section[aria-label="Workbenches"]').getByRole('button', { name: /^B\b/ }).click()
  await gone.waitFor({ timeout: 20_000 })
  await gone.getByRole('button', { name: 'Choose the folder…' }).click()
  const moved = await until(async () => saved().sessions.find((s) => s.id === 's_moved')?.cwd === movedTo && (await terminalText(page)).includes('moved-to'), 30_000)
  check('choosing the folder moves the session there and starts it', moved, `${saved().sessions.find((s) => s.id === 's_moved')?.cwd} ${(await terminalText(page)).slice(0, 200)}`)
  await shot('missing-folder-2.png')

  // Observe the archived session through the manual move too. The startup log covers the full
  // interval even if a wrongly started shell already exited.
  const remaining = observeArchiveUntil - performance.now()
  if (remaining > 0) await page.waitForTimeout(remaining)
  const starts = startedFolders()
  const restored = realpathSync(comesBack)
  const archived = realpathSync(archivedIn)
  check('an archived session does not start when its folder comes back', !starts.includes(archived) && !runsIn(archived), JSON.stringify(starts))
  // The ordinary session provides a positive control for both checks.
  check('a started shell is recorded and runs in its folder', starts.includes(restored) && runsIn(restored), JSON.stringify(starts))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
