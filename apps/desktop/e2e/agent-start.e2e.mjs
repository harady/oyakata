// End-to-end check of how an agent's terminal starts on Windows: a program (here Node) is started
// with no PowerShell behind it, and a PowerShell script named by its path is left to PowerShell,
// which runs it as before. So is a program named by a quoted path, in a folder with a space.
// Either way, once the agent ends, PowerShell is left in its terminal.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/agent-start.e2e.mjs
//
// Runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

if (process.platform !== 'win32') {
  console.log('skipped: how an agent starts without PowerShell is a Windows matter')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)

// A PowerShell script, as a person might set for an agent: named by its path, as written.
const script = join(userData, 'agent.ps1')
writeFileSync(script, "Write-Output 'ps1 agent ran'\r\n")
// A program in a folder with a space in its name, so its path is quoted.
const spaced = join(userData, 'my agent')
mkdirSync(spaced)
writeFileSync(join(spaced, 'agent.cmd'), '@echo quoted agent ran\r\n')
// A program: Node, running a stand-in that waits to be told to end.
const waiter = join(userData, 'waiter.mjs')
const cue = join(userData, 'cue')
writeFileSync(
  waiter,
  `import { existsSync } from 'node:fs'
process.stdout.write('exe agent waiting\\r\\n')
const t = setInterval(() => {
  if (!existsSync(${JSON.stringify(cue)})) return
  clearInterval(t)
  process.stdout.write('exe agent done\\r\\n')
  process.exit(0)
}, 100)
`,
)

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
const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_ps1', vendor: 'claude', cwd: work, title: 'Script agent', createdAt: 2 },
      { id: 's_exe', vendor: 'codex', cwd: work, title: 'Program agent', createdAt: 1 },
      { id: 's_quoted', vendor: 'grok', cwd: work, title: 'Quoted agent', createdAt: 0 },
    ],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1, 1], children: [pane('p_1', 's_ps1'), pane('p_2', 's_exe'), pane('p_3', 's_quoted')] } }],
    activeWorkbenchId: 'wb',
    settings: { commands: { claude: script, codex: `node '${waiter}'`, grok: `"${join(spaced, 'agent.cmd')}"` } },
  }),
)
/** The name of the process that started the one whose command line has `text`. */
const parentOf = (text) => {
  try {
    return execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `$p = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${text}*' -and $_.Name -eq 'node.exe' } | Select-Object -First 1; if ($p) { (Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)").Name }`,
      ],
      { encoding: 'utf8', windowsHide: true },
    ).trim()
  } catch {
    return ''
  }
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  const screen = (i) => page.locator('.pane .xterm-rows').nth(i).innerText()
  await page.locator('.pane .xterm').nth(2).waitFor({ timeout: 20_000 })

  // The script: PowerShell runs it (or says why it may not, where scripts are not allowed), and stays.
  check(
    'a PowerShell script named by its path is run by PowerShell, as before',
    await until(async () => /ps1 agent ran|running scripts is disabled|cannot be loaded/.test(await screen(0))),
    (await screen(0)).slice(-300),
  )
  check('and PowerShell is left once it ends', await until(async () => /PS [^\n]*>\s*$/.test(await screen(0))), (await screen(0)).slice(-300))

  // Its lines are narrow here: the words may be wrapped.
  check('a program named by a quoted path is run too', await until(async () => /quoted\s*agent\s*ran/.test(await screen(2))), (await screen(2)).slice(-300))

  // The program: started with no PowerShell behind it.
  check('a program starts', await until(async () => (await screen(1)).includes('exe agent waiting')), (await screen(1)).slice(-300))
  const parent = parentOf('waiter.mjs')
  check('with no PowerShell behind it', parent !== '' && !/powershell/i.test(parent), parent)
  writeFileSync(cue, '')
  check('once it ends, PowerShell is left, its last words kept', await until(async () => /exe agent done[\s\S]*PS [^\n]*>\s*$/.test(await screen(1))), (await screen(1)).slice(-300))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
