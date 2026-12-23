// End-to-end check of the status of Codex in a terminal in WSL: its hooks, given as `-c` overrides,
// run relays put beside its session's files there, which post to the session host there with the
// session's token from a variable (OYAKATA_HOOK_TOKEN); no file there holds it. Its tab shows what
// they tell. Hidden like layout.e2e.mjs.
//
//   pnpm build && pnpm e2e wsl-codex-status
//
// No real agent is started: `codex` there is a stand-in, run by the Node the app sends there, that
// runs the hooks it is given as Codex does, with the hook's JSON on their standard input. Needs WSL
// as wsl-terminal.e2e.mjs does (OYAKATA_E2E_WSL), and passes without it.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const distribution = process.platform === 'win32' ? process.env.OYAKATA_E2E_WSL || null : null
if (!distribution) {
  console.log('skipped: no distribution of WSL named (OYAKATA_E2E_WSL)')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const wslEnv = { ...process.env, WSL_UTF8: '1' }
const inWsl = (...args) => execFileSync('wsl.exe', ['-d', distribution, '--', ...args], { encoding: 'utf8', env: wslEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const writeInWsl = (path, text, mode = '644') => execFileSync('wsl.exe', ['-d', distribution, '--exec', 'sh', '-c', `cat > "$1" && chmod ${mode} "$1"`, 'sh', path], { input: text, env: wslEnv, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
const home = inWsl('sh', '-c', 'printf %s "$HOME"')
const folder = inWsl('mktemp', '-d', `${home}/oyakata-codex-status-XXXXXX`)
const place = `wsl://${distribution}${folder}`
const read = (name) => {
  try {
    return inWsl('cat', `${folder}/${name}`)
  } catch {
    return ''
  }
}

// The stand-in there, found on the PATH of a login shell (Ubuntu's profile adds ~/.local/bin). It
// reads the hooks from its `-c` overrides, runs each by sh with the hook's JSON on its standard
// input, as Codex does, and notes how each ended and what it printed. Told to (a file `go-on` in
// its folder), it ends its turn.
inWsl('mkdir', '-p', `${home}/.local/bin`)
writeInWsl(`${home}/.local/bin/codex`, `#!/bin/sh
for node in "$HOME"/.oyakata/host/*/node; do
  [ -x "$node" ] && exec "$node" "$HOME/.local/bin/status-codex.mjs" "$@"
done
echo 'no Node there' >&2
exit 1
`, '755')
writeInWsl(`${home}/.local/bin/status-codex.mjs`, `import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
const args = process.argv.slice(2)
const hooks = {}
for (let i = 0; i < args.length; i++) {
  const m = args[i - 1] === '-c' ? /^hooks\\.(\\w+)=.*command='([^']+)'/.exec(args[i]) : null
  if (m) hooks[m[1]] = m[2].replace(/\\\\ /g, ' ')
}
writeFileSync('hooks.json', JSON.stringify(hooks))
writeFileSync('had-token.txt', String(!!process.env.OYAKATA_HOOK_TOKEN))
const files = Object.values(hooks).flatMap((h) => {
  const dir = h.slice(0, h.lastIndexOf('/'))
  return ['codex-relay.js', 'codex-hook.sh', 'codex-permission.sh'].map((n) => { try { return readFileSync(dir + '/' + n, 'utf8') } catch { return '' } })
})
writeFileSync('relays.txt', files.join('\\n----\\n'))
const call = (event, extra = {}) => new Promise((done) => {
  const command = hooks[event]
  if (!command) return done(appendFileSync('hooks.log', event + ' none\\n'))
  const child = spawn('sh', ['-c', command], { stdio: ['pipe', 'pipe', 'ignore'] })
  let printed = ''
  child.stdout.on('data', (d) => (printed += d))
  child.on('close', (code) => done(appendFileSync('hooks.log', event + ' ' + code + ' ' + printed.length + '\\n')))
  child.stdin.end(JSON.stringify({ hook_event_name: event, session_id: '019b0000-0000-7000-8000-00000000c0de', cwd: process.cwd(), ...extra }))
})
console.log('stand-in codex here')
await call('UserPromptSubmit', { prompt: 'hello' })
while (!existsSync('go-on')) await new Promise((r) => setTimeout(r, 300))
await call('Stop')
setInterval(() => {}, 1000)
`)

writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_codex', vendor: 'codex', cwd: place, title: 'Codex in WSL', createdAt: 1, view: 'terminal' }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_codex' } }],
  activeWorkbenchId: 'wb_main',
  settings: {},
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 300))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const statusOf = (page) => page.locator('.pane .tab.on .tab-status').first().getAttribute('title', { timeout: 2000 }).catch(() => 'not shown')

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1' } })
try {
  const page = await app.firstWindow({ timeout: 30_000 })
  // The first time, Node and the host are sent there: some minutes on a slow network.
  check('Codex starts in a terminal there', await until(() => read('hooks.json') !== '', 240_000), (await page.locator('.pane').first().innerText().catch(() => '')).slice(-400))
  const hooks = JSON.parse(read('hooks.json') || '{}')
  check('it is given its hooks, by relays there', ['UserPromptSubmit', 'PermissionRequest', 'Stop'].every((e) => typeof hooks[e] === 'string' && hooks[e].startsWith('/')), read('hooks.json'))
  check('and it is given the token in a variable', read('had-token.txt') === 'true', read('had-token.txt'))
  check('no file of its relays holds the token', read('relays.txt').includes('OYAKATA_HOOK_TOKEN') && !/[0-9a-f]{40,}/.test(read('relays.txt')), read('relays.txt').slice(0, 400))
  check('its hooks reach the host there', await until(() => /^UserPromptSubmit 0 0$/m.test(read('hooks.log')), 30_000), read('hooks.log'))
  check('its tab says it is working', await until(async () => (await statusOf(page)) === 'Working', 30_000), await statusOf(page))
  inWsl('touch', `${folder}/go-on`)
  check('its turn ended, the tab says so', await until(async () => /^Stop 0 0$/m.test(read('hooks.log')) && (await statusOf(page)) !== 'Working', 30_000), `${await statusOf(page)} ${read('hooks.log')}`)
} finally {
  check('the app closes by itself', await closeApp(app))
  try {
    inWsl('rm', '-rf', '--', folder, `${home}/.local/bin/status-codex.mjs`, `${home}/.local/bin/codex`)
  } catch {
    // Left in a machine thrown away after the run.
  }
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
