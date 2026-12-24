// End-to-end check that the `oyakata` command still reaches the app after the app (and the session
// host that keeps the sessions' addresses) starts again: a program a session started before then,
// still running with the address the session had, reads the port the app is on now from the file
// the app keeps (OYAKATA_CLI_PORT_FILE), and the app takes the token it was given before, as the
// session's, by the hash it kept. No file the app keeps holds a token. Drives a build of the app
// with Playwright.
//
//   pnpm build && node e2e/cli-restart.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. The session is a plain shell; the program started before the
// restart is this check itself, run with the session's variables as they were.

import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const work = join(userData, 'work')
const scratch = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && !k.startsWith('OYAKATA_CLI_') && k !== 'OYAKATA_SESSION_ID'))

mkdirSync(work)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_one', vendor: 'shell', cwd: work, title: 'Restarted shell', createdAt: 1 }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_one' } }],
    activeWorkbenchId: 'wb_main',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 20_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(200)
  }
  return false
}
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const hostPid = () => {
  try {
    return JSON.parse(readFileSync(join(userData, 'session-host.json'), 'utf8')).pid
  } catch {
    return null
  }
}

/** The names in a folder of the data folder, and what each is: the app runs while we look, so Chromium's temporary files can be gone by the time one is read. What is gone is left out. */
function entriesOf(dir) {
  let names
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const entries = []
  for (const name of names) {
    const path = join(dir, name)
    try {
      entries.push({ name, path, stat: lstatSync(path) })
    } catch {
      // Gone since the folder was listed.
    }
  }
  return entries
}

/** The `oyakata` command's script the app wrote into its data folder. */
function cliScript() {
  const found = []
  const walk = (dir, depth) => {
    for (const { name, path, stat } of entriesOf(dir)) {
      if (name === 'oyakata-cli.js') found.push(path)
      else if (depth < 3 && stat.isDirectory()) walk(path, depth + 1)
    }
  }
  walk(userData, 0)
  return found[0] ?? null
}

/** The files of the data folder that could not be read while the app ran. */
const unread = new Set()
/** The files of the data folder that hold `text`. */
function filesHolding(text) {
  const found = []
  const walk = (dir, depth) => {
    for (const { path, stat } of entriesOf(dir)) {
      // Electron keeps links to nothing in its data folder on Linux (SingletonCookie): no file to read.
      // Nor is a session host's socket (Linux and macOS), which cannot be read as a file; the next start removes those left (pruneHostSockets).
      if (stat.isSymbolicLink() || stat.isSocket()) continue
      if (stat.isDirectory()) {
        if (depth < 4) walk(path, depth + 1)
      } else if (stat.size < 5_000_000) {
        // A file the app holds open (its logs, say) cannot always be read on Windows: told, not skipped silently.
        let content
        try {
          content = readFileSync(path)
        } catch (err) {
          // One that is gone is not one that could not be read.
          if (err?.code !== 'ENOENT') unread.add(path)
          continue
        }
        if (content.includes(text)) found.push(path)
      }
    }
  }
  walk(userData, 0)
  return found
}

/** Runs the command as a program started in the session would, with the variables it was given. */
function oyakata(vars, ...args) {
  const r = spawnSync(process.execPath, [cliScript(), ...args], { env: { ...env, OYAKATA_SESSION_ID: 's_one', ...vars }, encoding: 'utf8', timeout: 30_000, windowsHide: true })
  return { code: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') }
}

/** Launches the app, and has the session's shell write down its command's variables. */
async function launch(label) {
  const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })
  // Outside the data folder, which is searched for the tokens.
  const out = join(scratch, `vars-${label}.txt`)
  rmSync(out, { force: true })
  const write =
    process.platform === 'win32'
      ? `Set-Content -LiteralPath '${out}' -Value ($env:OYAKATA_CLI_URL + "|" + $env:OYAKATA_CLI_PORT_FILE)`
      : `printf '%s|%s' "$OYAKATA_CLI_URL" "$OYAKATA_CLI_PORT_FILE" > '${out}'`
  await until(async () => /\S/.test(await page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')))
  await page.waitForTimeout(1500)
  await page.locator('.pane .xterm').click()
  await page.keyboard.insertText(write)
  await page.keyboard.press('Enter')
  await until(() => existsSync(out) && readFileSync(out, 'utf8').includes('|'))
  const [url = '', file = ''] = existsSync(out) ? readFileSync(out, 'utf8').trim().split('|') : []
  return { app, url, file }
}

const tokens = []
let first = null
let second = null
try {
  first = await launch('first')
  check('the session is given its address, and the file of the port', /^http:\/\/127\.0\.0\.1:\d+\//.test(first.url) && !!first.file, `${first.url ? 'url' : 'no url'} ${first.file ? 'file' : 'no file'}`)
  check('the file holds the port, and nothing else', existsSync(first.file) && readFileSync(first.file, 'utf8').trim() === new URL(first.url).port)
  const token = new URL(first.url).pathname.split('/')[2] ?? ''
  tokens.push(token)
  check('no file the app keeps holds the token', !!token && !filesHolding(token).length, filesHolding(token).join(', '))
  const before = { OYAKATA_CLI_URL: first.url, OYAKATA_CLI_PORT_FILE: first.file }
  check('the command reaches the app', oyakata(before, 'session', 'list').code === 0)
  const firstHost = hostPid()

  // The app goes, and its session host with it; started again, both get new addresses.
  await first.app.close()
  first = null
  check('the session host goes with the app', await until(() => !firstHost || !alive(firstHost)))

  second = await launch('second')
  check('started again, the session has a new address', !!second.url && second.url !== first?.url && second.url !== before.OYAKATA_CLI_URL)
  check('its port in the same file', second.file === before.OYAKATA_CLI_PORT_FILE && readFileSync(second.file, 'utf8').trim() === new URL(second.url).port, `${second.file} ${before.OYAKATA_CLI_PORT_FILE}`)
  const token2 = new URL(second.url).pathname.split('/')[2] ?? ''
  tokens.push(token2)
  check('nor its new one', !!token2 && !filesHolding(token2).length, filesHolding(token2).join(', '))

  // A program started before the restart: the address it was given no longer answers…
  const without = oyakata({ OYAKATA_CLI_URL: before.OYAKATA_CLI_URL }, 'session', 'list')
  check('the old address alone no longer reaches the app', without.code !== 0, without.out.trim())
  // …and with the file, its command reaches the app as the session.
  const withFile = oyakata(before, 'session', 'list')
  check('a program started before the restart still reaches the app', withFile.code === 0 && /Restarted shell/.test(withFile.out), withFile.out.trim().slice(0, 200))
  const note = oyakata(before, 'session', 'note', 'still here')
  check('and acts as its session', note.code === 0 && /Restarted shell/.test(note.out), note.out.trim())
} catch (err) {
  console.error(err)
  failed++
} finally {
  await first?.app.close().catch(() => {})
  await second?.app.close().catch(() => {})
}

// What could not be read while the app ran, read now that it has gone.
const stillUnread = [...unread].filter((path) => {
  try {
    const content = readFileSync(path)
    return tokens.some((token) => token && content.includes(token))
  } catch {
    return true
  }
})
check('nor any file the app held open', !stillUnread.length, stillUnread.join(', '))

console.log(failed ? `${failed} check(s) failed` : 'All checks passed')
process.exit(failed ? 1 : 0)
