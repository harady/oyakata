// End-to-end check of the `oyakata` command in sessions in WSL, as ssh-windows-cli.e2e.mjs checks
// it over SSH: what a session there may ask, about the sessions there only, and the same after the
// app starts again. Here the command is run as an agent runs it, by its name on PATH (see
// withFarCliCommand). Hidden like layout.e2e.mjs.
//
//   pnpm build && pnpm e2e wsl-cli
//
// No real agent is started: `claude` there is a stand-in, run by the Node the app sends there (see
// farCliStandIn.mjs). Needs WSL as wsl-terminal.e2e.mjs does (OYAKATA_E2E_WSL), and passes without it.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkFirstRound, checkSecondRound, farCliStandIn } from './farCliStandIn.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const distribution = process.platform === 'win32' ? process.env.OYAKATA_E2E_WSL || null : null
if (!distribution) {
  console.log('skipped: no distribution of WSL named (OYAKATA_E2E_WSL)')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const localFolder = tempFolder()
const wslEnv = { ...process.env, WSL_UTF8: '1' }
const inWsl = (...args) => execFileSync('wsl.exe', ['-d', distribution, '--', ...args], { encoding: 'utf8', env: wslEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const writeInWsl = (path, text, mode = '644') => execFileSync('wsl.exe', ['-d', distribution, '--exec', 'sh', '-c', `cat > "$1" && chmod ${mode} "$1"`, 'sh', path], { input: text, env: wslEnv, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
const home = inWsl('sh', '-c', 'printf %s "$HOME"')
const folder = inWsl('mktemp', '-d', `${home}/oyakata-cli-XXXXXX`)
const place = `wsl://${distribution}${folder}`
const read = (name) => {
  try {
    return inWsl('cat', `${folder}/${name}`)
  } catch {
    return ''
  }
}

// The stand-in there, found on the PATH of a login shell (Ubuntu's profile adds ~/.local/bin).
inWsl('mkdir', '-p', `${home}/.local/bin`)
writeInWsl(`${home}/.local/bin/claude`, `#!/bin/sh
for node in "$HOME"/.oyakata/host/*/node; do
  [ -x "$node" ] && exec "$node" "$HOME/.local/bin/cli-claude.cjs" "$@"
done
echo 'no Node there' >&2
exit 1
`, '755')
writeInWsl(`${home}/.local/bin/cli-claude.cjs`, farCliStandIn(`(args) => {
  const r = spawnSync('sh', ['-c', 'oyakata "$@"', 'sh', ...args], { encoding: 'utf8' })
  return { code: r.status, out: ((r.stdout || '') + (r.stderr || '')).trim() }
}`))


// A conversation of this computer, in the Claude Code folder the app is given: the other session
// there says its conversation is this one. None of it is to be read there.
const secret = 'only-on-this-computer-' + randomUUID()
const forgedId = randomUUID()
const claudeHome = tempFolder()
mkdirSync(join(claudeHome, 'projects', 'here'), { recursive: true })
writeFileSync(join(claudeHome, 'projects', 'here', `${forgedId}.jsonl`), [
  { type: 'user', sessionId: forgedId, uuid: randomUUID(), timestamp: new Date().toISOString(), message: { role: 'user', content: secret } },
  { type: 'assistant', sessionId: forgedId, uuid: randomUUID(), timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: secret }] } },
].map((l) => JSON.stringify(l)).join('\n') + '\n')
writeInWsl(`${folder}/forged-id`, forgedId)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_far', vendor: 'claude', cwd: place, title: 'Claude there', createdAt: 1, view: 'terminal' },
    { id: 's_two', vendor: 'claude', cwd: place, title: 'Claude two', createdAt: 2, view: 'terminal' },
    { id: 's_here', vendor: 'shell', cwd: localFolder, title: 'Local helper', createdAt: 3 },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1, 1], children: [{ kind: 'pane', id: 'p1', sessionId: 's_far' }, { kind: 'pane', id: 'p2', sessionId: 's_two' }, { kind: 'pane', id: 'p3', sessionId: 's_here' }] } }],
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
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1', CLAUDE_CONFIG_DIR: claudeHome } })

let app
try {
  app = await launch()
  const page = await app.firstWindow({ timeout: 30_000 })
  // The first time, Node and the host are sent there: some minutes on a slow network.
  check('the stand-in runs the command there, by its name', await until(() => read('cli-1.json') !== '', 240_000), (await page.locator('.pane').first().innerText().catch(() => '')).slice(-400))
  const env = JSON.parse(read('s_far-env.json') || '{}')
  check('its folder is first on PATH there, after the profile', !!env.bin && env.path.split(':')[0] === env.bin, JSON.stringify(env).slice(0, 300))
  checkFirstRound(JSON.parse(read('cli-1.json') || '{}'), check, secret)
  check('the app closes by itself', await closeApp(app, 'first'))
  app = await launch()
  // Started again, the stand-in asks at once. The app is kept busy just after it asks the host there to
  // start it, as one starting many sessions can be: the host's word that it started and the stand-in's
  // first request then come in one piece, before the app is through starting it.
  await app.evaluate(() => {
    const { Socket } = process.getBuiltinModule('node:net')
    const write = Socket.prototype.write
    Socket.prototype.write = function (chunk, ...rest) {
      const written = write.call(this, chunk, ...rest)
      // Written as text, or as the bytes of it (through the stream to the host there).
      const text = typeof chunk === 'string' ? chunk : chunk instanceof Uint8Array ? Buffer.from(chunk).toString() : ''
      if (!globalThis.keptBusy && text.includes('"t":"spawn"') && text.includes('"id":"s_far"')) {
        globalThis.keptBusy = true
        for (const until = Date.now() + 4000; Date.now() < until; );
      }
      return written
    }
  })
  await app.firstWindow({ timeout: 30_000 })
  check('started again, the stand-in runs it again', await until(() => read('cli-2.json') !== '', 240_000))
  check('the app was kept busy as it started there', await app.evaluate(() => globalThis.keptBusy === true))
  checkSecondRound(JSON.parse(read('cli-2.json') || '{}'), check)
  check('the app closes by itself', await closeApp(app, 'second'))

  // Two agents whose files cannot be written there (a file is where their folder goes): the command's, and Claude Code's settings.
  writeInWsl(`${home}/.local/bin/codex`, '#!/bin/sh\necho other-here\necho "command-$(command -v oyakata >/dev/null && echo there || echo none)"\necho x >> other-starts\nexec sleep 1000\n', '755')
  // One for each app that was here: a run of this check before it leaves its own.
  const sessionsThere = inWsl('find', `${home}/.oyakata`, '-type', 'd', '-name', 's_far').split('\n').map((path) => posix.dirname(path.trim()))
  for (const at of sessionsThere) for (const id of ['s_other', 's_bare']) writeInWsl(`${at}/${id}`, '')
  const state = JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    ...state,
    sessions: [...state.sessions, { id: 's_other', vendor: 'codex', cwd: place, title: 'Other there', createdAt: 4, view: 'terminal' }, { id: 's_bare', vendor: 'claude', cwd: place, title: 'Claude bare', createdAt: 5, view: 'terminal' }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp2', direction: 'row', sizes: [1, 1], children: [{ kind: 'pane', id: 'p_other', sessionId: 's_other' }, { kind: 'pane', id: 'p_bare', sessionId: 's_bare' }] } }],
  }))
  // Without the command it is not told which session it is in: the stand-in names its notes so.
  const bareEnv = 'undefined-env.json'
  for (const start of ['started', 'taken up again']) {
    app = await launch()
    const page = await app.firstWindow({ timeout: 30_000 })
    const shown = async () => (await page.locator('.pane').first().innerText().catch(() => '')).replace(/\s+/g, ' ')
    check(`an agent is ${start} where the command cannot be put`, await until(async () => (await shown()).includes('other-here'), 60_000), (await shown()).slice(-400))
    // A line for each start: one more each time the app opens.
    const starts = start === 'started' ? 'x' : 'xx'
    check('without the command, and only once', await until(async () => (await shown()).includes('command-none') && read('other-starts').replace(/\s+/g, '') === starts), `${(await shown()).slice(-200)} / ${read('other-starts')}`)
    const bare = async () => (await page.locator('.pane').nth(1).innerText().catch(() => '')).replace(/\s+/g, ' ')
    check(`and Claude Code is ${start} without its settings`, await until(async () => (await bare()).includes('stand-in claude here') && JSON.parse(read(bareEnv)).bin === ''), `${(await bare()).slice(-400)} / ${read(bareEnv).slice(0, 200)}`)
    if (start === 'started') check('the app closes by itself', await closeApp(app, 'third'))
  }
} finally {
  if (app) check('the app closes by itself', await closeApp(app, 'last'))
  try {
    inWsl('rm', '-rf', '--', folder, `${home}/.local/bin/cli-claude.cjs`, `${home}/.local/bin/codex`)
  } catch {
    // Left in a machine thrown away after the run.
  }
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
process.exit(0)
