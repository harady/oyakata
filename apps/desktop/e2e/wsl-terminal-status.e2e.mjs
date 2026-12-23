// End-to-end check of the status of Claude Code in a terminal in WSL: its hooks post to the
// session host there, which passes them on, and its tab shows what they tell. The settings file it
// is given there holds no token: its hooks send the one in a variable it is given
// (OYAKATA_HOOK_TOKEN), as Claude Code fills in the variables a hook names. Hidden like
// layout.e2e.mjs.
//
//   pnpm build && pnpm e2e wsl-terminal-status
//
// No real agent is started: `claude` there is a stand-in, run by the Node the app sends there,
// that calls the hooks of the settings it is given. Needs WSL as wsl-terminal.e2e.mjs does
// (OYAKATA_E2E_WSL), and passes without it.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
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
const folder = inWsl('mktemp', '-d', `${home}/oyakata-status-XXXXXX`)
const place = `wsl://${distribution}${folder}`
const read = (name) => {
  try {
    return inWsl('cat', `${folder}/${name}`)
  } catch {
    return ''
  }
}

// The stand-in there, found on the PATH of a login shell (Ubuntu's profile adds ~/.local/bin),
// run on the Node the app sends with its host. It calls its hooks as Claude Code does, filling in
// the variables they name, and notes what each was answered. Told to (a file `go-on` in its
// folder), it ends its turn.
inWsl('mkdir', '-p', `${home}/.local/bin`)
writeInWsl(`${home}/.local/bin/claude`, `#!/bin/sh
for node in "$HOME"/.oyakata/host/*/node; do
  [ -x "$node" ] && exec "$node" "$HOME/.local/bin/status-claude.mjs" "$@"
done
echo 'no Node there' >&2
exit 1
`, '755')
writeInWsl(`${home}/.local/bin/status-claude.mjs`, `import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
const settings = args.includes('--settings') ? JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8')) : { hooks: {} }
writeFileSync('settings.json', JSON.stringify(settings))
writeFileSync('had-token.txt', String(!!process.env.OYAKATA_HOOK_TOKEN))
const call = async (event, extra = {}) => {
  const hook = settings.hooks[event]?.[0]?.hooks?.[0]
  if (!hook) return appendFileSync('hooks.log', event + ' none\\n')
  const headers = { 'content-type': 'application/json' }
  for (const [k, v] of Object.entries(hook.headers ?? {})) headers[k] = v.replace(/\\$\\{?([A-Z_][A-Z0-9_]*)\\}?/g, (all, n) => ((hook.allowedEnvVars ?? []).includes(n) ? process.env[n] ?? '' : all))
  const code = await fetch(hook.url, { method: 'POST', headers, body: JSON.stringify({ hook_event_name: event, session_id: 'vendor-wsl', ...extra }) }).then((r) => r.status, () => 'failed')
  appendFileSync('hooks.log', event + ' ' + code + '\\n')
}
console.log('stand-in claude here')
await call('UserPromptSubmit', { prompt: 'hello' })
await call('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission' })
// A subagent it starts, as Claude Code tells of one.
if (existsSync('record-path.txt')) await call('SubagentStart', { agent_id: 'a9', agent_type: 'far-helper', transcript_path: readFileSync('record-path.txt', 'utf8') })
while (!existsSync('go-on')) await new Promise((r) => setTimeout(r, 300))
await call('Stop')
setInterval(() => {}, 1000)
`)

// What this PC keeps under the same names: the session there is shown from what comes from there.
const recordHere = join(userData, 'records', 'here.jsonl')
mkdirSync(join(userData, 'records', 'here', 'subagents'), { recursive: true })
writeFileSync(recordHere, '')
writeFileSync(join(userData, 'records', 'here', 'subagents', 'agent-a9.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Kept on this PC', finished: false }))
writeInWsl(`${folder}/record-path.txt`, recordHere)

writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_wsl', vendor: 'claude', cwd: place, title: 'Claude in WSL', createdAt: 1, view: 'terminal' }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_wsl' } }],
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
  check('Claude Code starts in a terminal there', await until(() => read('settings.json') !== '', 240_000), (await page.locator('.pane').first().innerText().catch(() => '')).slice(-400))
  const settings = read('settings.json')
  check('its settings hold no token, only the name of the variable', !/[0-9a-f]{40,}/.test(settings) && settings.includes('Bearer $OYAKATA_HOOK_TOKEN'), settings.slice(0, 300))
  check('and it is given the token in that variable', read('had-token.txt') === 'true', read('had-token.txt'))
  check('its hooks reach the host there', await until(() => /^UserPromptSubmit 20\d$/m.test(read('hooks.log')) && /^Notification 20\d$/m.test(read('hooks.log')), 30_000), read('hooks.log'))
  check('its tab says it needs the person', await until(async () => (await statusOf(page)) === 'Needs you', 30_000), await statusOf(page))
  const subagent = page.locator('.sidebar li.subagent')
  check('a subagent it starts there is listed under it', await until(async () => (await subagent.count()) === 1), await page.locator('.sidebar .sessions').innerText().catch(() => ''))
  await new Promise((r) => setTimeout(r, 4000))
  check('and it is shown from what comes from there alone', !(await page.locator('.sidebar .sessions').innerText()).includes('Kept on this PC'), await page.locator('.sidebar .sessions').innerText())
  inWsl('touch', `${folder}/go-on`)
  check('its turn ended, the tab says so', await until(async () => /^Stop 20\d$/m.test(read('hooks.log')) && (await statusOf(page)) !== 'Needs you' && (await statusOf(page)) !== 'Working', 30_000), `${await statusOf(page)} ${read('hooks.log')}`)
} finally {
  check('the app closes by itself', await closeApp(app))
  try {
    inWsl('rm', '-rf', '--', folder, `${home}/.local/bin/status-claude.mjs`)
  } catch {
    // Left in a machine thrown away after the run.
  }
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
