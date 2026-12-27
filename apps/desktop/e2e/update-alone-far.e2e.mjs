// End-to-end check that Oyakata takes no update by itself while a session is cut off from its machine, or a
// file comes from there, with no window open; and that closing the window does not stop such a file. As in
// update-alone.e2e.mjs, nothing is installed: a hidden run counts each time the update would have been taken.
//
//   pnpm build && node e2e/update-alone-far.e2e.mjs
//
// On macOS only: there the app stays by its icon as its window closes, and the other machine is this one, with
// another home folder, behind a stand-in for `ssh`. `claude` there is a stand-in too.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, realpathSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rootArgs, tempFolder } from './testData.mjs'

if (process.platform !== 'darwin') {
  console.log('update-alone-far: passed (skipped: it needs macOS)')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const data = tempFolder()
const root = realpathSync(tempFolder('alone-far-'))
const [own, there, bin, ours, work] = ['own', 'there', 'bin', 'ours', 'work'].map((name) => join(root, name))
for (const folder of [join(own, '.ssh'), there, bin, ours, work]) mkdirSync(folder, { recursive: true })
const down = join(root, 'down')
const place = `ssh://dev-box${work}`

// "hold" is worked on until the file "go" is there.
writeFileSync(join(bin, 'claude.mjs'), `import { existsSync, readFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.351 (Claude Code)'); process.exit(0) }
const out = (o) => process.stdout.write(JSON.stringify({ session_id: 'stand-in', ...o }) + '\\n')
const hooks = JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8')).hooks ?? {}
const hook = async (name, extra = {}) => {
  const h = hooks[name]?.[0]?.hooks?.[0]
  const headers = { 'content-type': 'application/json' }
  for (const [k, v] of Object.entries(h?.headers ?? {})) headers[k] = v.replace(/\\$\\{?([A-Z_][A-Z0-9_]*)\\}?/g, (all, name) => ((h.allowedEnvVars ?? []).includes(name) ? process.env[name] ?? '' : all))
  if (h?.url) await fetch(h.url, { method: 'POST', headers, body: JSON.stringify({ hook_event_name: name, session_id: 'stand-in', ...extra }) }).catch(() => {})
}
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
process.stdin.on('end', () => process.exit(0))
let rest = ''
process.stdin.setEncoding('utf8').on('data', async (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; ) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type !== 'user') continue
    await hook('UserPromptSubmit', { prompt: 'hold' })
    while (!existsSync('go')) await new Promise((r) => setTimeout(r, 100))
    out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    await hook('Stop')
  }
})
`)
writeFileSync(join(bin, 'claude'), `#!/bin/sh\nexec '${process.execPath}' '${join(bin, 'claude.mjs')}' "$@"\n`, { mode: 0o755 })
for (const name of ['.profile', '.bash_profile', '.zprofile', '.bashrc', '.zshrc']) {
  writeFileSync(join(there, name), `PATH='${bin}':$PATH\n`)
  writeFileSync(join(own, name), `PATH='${ours}':$PATH\n`)
}
// Its settings, when asked for them; else what it is given is run here, unless the machine is away.
writeFileSync(join(ours, 'ssh'), `#!/bin/sh
if [ "$1" = -G ]; then printf 'user me\\nhostname dev-box\\nidentityfile ~/.ssh/id_ed25519\\n'; exit 0; fi
if [ -e '${down}' ]; then echo 'ssh: connect to host dev-box port 22: Network is unreachable' >&2; exit 255; fi
for last; do :; done
export HOME='${there}'
cd && exec /bin/sh -c "$last"
`, { mode: 0o755 })

writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_far', vendor: 'claude', cwd: place, title: 'Claude there', createdAt: 1, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_far' } }],
  activeWorkbenchId: 'wb_main',
  settings: { trustedFolders: [place] },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await Promise.resolve(test()).catch(() => false)) return true
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const saved = join(root, 'saved.bin')
const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir, ...rootArgs],
  env: {
    ...env, HOME: own, PATH: `${ours}${delimiter}${process.env.PATH}`, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', OYAKATA_SAVE_COPY_TO: saved,
    OYAKATA_TEST_UPDATE_READY: '99.0.0', OYAKATA_UPDATE_ALONE_QUIET_MS: '1000', OYAKATA_FOLD_AFTER_MS: '300',
  },
})
const taken = () => app.evaluate(() => globalThis.oyakataTestUpdateAlone.taken)
const holds = () => app.evaluate(() => globalThis.oyakataTestUpdateAlone.holds())
const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
const close = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
/** The update is not taken for a while, for this reason. */
const heldBy = async (what, reason) => {
  const found = await until(async () => (await holds()) === reason)
  await sleep(300)
  const before = await taken()
  await sleep(3500)
  const now = await holds()
  check(`${what}: the update is not taken`, found && now === reason && (await taken()) === before, `${now}; ${before} to ${await taken()}`)
}
const goes = async (what, ms = 30_000) => {
  const before = await taken()
  check(`${what}: once that is over, it is`, await until(async () => (await taken()) > before, ms), String(await holds()))
}
/** The programs through which the app reaches that machine. */
const connections = () => execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 1e8 }).split('\n').filter((line) => line.includes(`${there}/.oyakata/`) && /(connect|far)\.js/.test(line)).map((line) => Number(line.trim().split(/\s+/)[0]))
try {
  const page = await app.firstWindow()
  const box = page.locator('.composer textarea')
  check('the chat there is ready', await until(() => box.isEnabled(), 240_000), await page.locator('.pane').first().innerText().catch(() => ''))
  // How it gets there is asked of ssh once it is reached; without the answer, it is not connected again by itself.
  await sleep(2000)
  await box.fill('hold')
  await box.press('Enter')
  await until(() => page.locator('.composer .stop').isVisible())
  await close()
  check('its window closes', await until(async () => (await windows()) === 0))
  await heldBy('an agent at work there', 'session s_far is working')

  appendFileSync(down, '')
  for (const pid of connections()) try { process.kill(pid, 'SIGKILL') } catch { /* It ended with another. */ }
  await heldBy('cut off from there', 'a session is being reconnected')
  rmSync(down)
  await heldBy('connected again, the agent at work still', 'session s_far is working')
  writeFileSync(join(work, 'go'), '')
  await goes('its turn')

  const opened = app.waitForEvent('window')
  await app.evaluate(() => globalThis.oyakataTestTray.open())
  const again = await opened
  await until(() => again.locator('.composer textarea').isEnabled(), 60_000)
  // It takes no room there, and long enough to come.
  const SIZE = 3 * 1024 ** 3
  writeFileSync(join(work, 'vast.bin'), '')
  truncateSync(join(work, 'vast.bin'), SIZE)
  check('(a file begins to come)', (await again.evaluate((at) => window.oyakata.downloadFar(at), `${place}/vast.bin`)) === null)
  await close()
  await heldBy('a file that comes from there', 'a copy is being made')
  check('it still comes', !existsSync(saved))
  await goes('the file', 240_000)
  check('and is there whole, though the window was closed', existsSync(saved) && statSync(saved).size === SIZE, String(existsSync(saved) && statSync(saved).size))
  check('the closed window is let go then', await until(async () => (await windows()) === 0))
} catch (err) {
  check('the check ran to its end', false, String(err?.stack ?? err))
} finally {
  await Promise.race([app.close().catch(() => {}), sleep(15_000)])
}
console.log(failed ? `${failed} failed` : 'update-alone-far: ok')
process.exit(failed ? 1 : 0)
