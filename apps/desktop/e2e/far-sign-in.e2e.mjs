// End-to-end check of a sign-in begun by a command on a machine reached over SSH: the page it names
// opens here, and the browser gets back to the command there, by the same port, which leads there only
// for that. In use here, that port is said, and the page is not opened. Hidden like layout.e2e.mjs.
//
// The machine must have ports of its own, which this computer in another guise has not. So it is an
// SSH server in a network of its own (`ip netns`), with a home folder of its own. That needs root, so
// this runs on GitHub's Linux machines only; elsewhere it passes. Nobody signs in: both the page and the
// command are small stand-ins.
//
//   pnpm build && node e2e/far-sign-in.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { connect, createServer as createTcp } from 'node:net'
import { userInfo } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { questionsOf } from './dialogs.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

if (process.platform !== 'linux' || !process.env.GITHUB_ACTIONS) {
  console.log('skipped: it needs a Linux machine of GitHub')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const root = realpathSync(tempFolder('far-sign-in-'))
const [home, own, bin, keys] = ['home', 'own', 'bin', 'keys'].map((name) => join(root, name))
for (const folder of [home, own, bin, keys]) mkdirSync(folder, { mode: 0o700 })
const run = (file, ...args) => execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const NET = 'oyakata-there'
const [HERE, THERE] = ['10.213.7.1', '10.213.7.2']
/** Where the command there waits for the browser: as `codex login` does. */
const BACK = 1455

const listen = (server, port, at) => new Promise((done, fail) => server.once('error', fail).listen(port, at, () => done(server.address().port)))
let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const answers = (port) => new Promise((done) => {
  const probe = connect(port, '127.0.0.1', () => { probe.destroy(); done(true) })
  probe.on('error', () => done(false))
})
/** Where this computer listens at a port. */
const listening = (port) => run('ss', '-Hltn', `sport = :${port}`).split('\n').filter(Boolean).map((line) => line.trim().split(/\s+/)[3])

/** What the browser brought back to the command there. The page lies over the terminal by then. */
const got = () => readFileSync(join(home, 'got.log'), 'utf8')

let app
let letGo = () => {}
const asked = []
try {
  // The machine.
  run('sudo', '-n', 'ip', 'netns', 'add', NET)
  run('sudo', '-n', 'ip', 'link', 'add', 'oyakata0', 'type', 'veth', 'peer', 'name', 'oyakata1', 'netns', NET)
  // It would get an address a moment later, and what the app fetches just then fails as the network changes.
  run('sudo', '-n', 'sysctl', '-qw', 'net.ipv6.conf.oyakata0.disable_ipv6=1')
  run('sudo', '-n', 'ip', 'addr', 'add', `${HERE}/24`, 'dev', 'oyakata0')
  run('sudo', '-n', 'ip', 'link', 'set', 'oyakata0', 'up')
  const inside = (...args) => run('sudo', '-n', 'ip', 'netns', 'exec', NET, ...args)
  inside('ip', 'addr', 'add', `${THERE}/24`, 'dev', 'oyakata1')
  inside('ip', 'link', 'set', 'oyakata1', 'up')
  inside('ip', 'link', 'set', 'lo', 'up')
  for (const name of ['server', 'person']) run('ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-f', join(keys, name))
  const config = join(keys, 'sshd_config')
  writeFileSync(config, [`ListenAddress ${THERE}`, `HostKey ${join(keys, 'server')}`, `AuthorizedKeysFile ${join(keys, 'person.pub')}`, 'PidFile none', 'UsePAM yes', 'StrictModes no', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no', `SetEnv "HOME=${home}"`, ''].join('\n'))
  run('sudo', '-n', 'mkdir', '-p', '/run/sshd')
  // In the background once it listens; ended with its network's other programs below.
  const started = spawnSync('sudo', ['-n', 'ip', 'netns', 'exec', NET, '/usr/sbin/sshd', '-E', join(keys, 'log'), '-f', config], { encoding: 'utf8' })
  if (started.status !== 0) throw new Error(`the SSH server did not start: ${started.stderr}`)
  writeFileSync(join(keys, 'known'), `${THERE} ${readFileSync(join(keys, 'server.pub'), 'utf8')}`)
  writeFileSync(join(keys, 'config'), `Host dev-box\n  HostName ${THERE}\n  User ${userInfo().username}\n  IdentityFile ${join(keys, 'person')}\n  IdentitiesOnly yes\n  UserKnownHostsFile ${join(keys, 'known')}\n`)
  // The person's own ssh, with settings of this check's own.
  writeFileSync(join(bin, 'ssh'), `#!/bin/sh\nexec /usr/bin/ssh -F '${join(keys, 'config')}' "$@"\n`)
  chmodSync(join(bin, 'ssh'), 0o755)
  for (const name of ['.profile', '.bash_profile', '.zprofile', '.bashrc', '.zshrc']) writeFileSync(join(own, name), `PATH='${bin}':$PATH\n`)
  await new Promise((r) => setTimeout(r, 3_000))
  check('the machine has ports of its own', run(join(bin, 'ssh'), 'dev-box', 'ip -o addr').includes(THERE))

  // The page to sign in at, which sends the browser back to where the link says.
  const site = createServer((req, res) => {
    const url = new URL(req.url, `http://${HERE}`)
    if (url.pathname !== '/authorize') return void res.writeHead(404).end()
    asked.push(url.searchParams.get('state'))
    void new Promise((done) => (letGo = done)).then(() => res.writeHead(302, { location: `${url.searchParams.get('redirect_uri')}?code=${url.searchParams.get('state')}` }).end())
  })
  const sitePort = await listen(site, 0, HERE)
  const page = (state) => `http://${HERE}:${sitePort}/authorize?state=${state}&redirect_uri=${encodeURIComponent(`http://localhost:${BACK}/auth/callback`)}`
  // The command: ends once the browser is back.
  writeFileSync(join(home, 'sign-in.js'), `const state = process.argv[2]
const server = require('node:http').createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname !== '/auth/callback') return res.writeHead(404).end()
  res.setHeader('connection', 'close')
  res.end('Signed in there, ' + state)
  require('node:fs').appendFileSync(${JSON.stringify(join(home, 'got.log'))}, url.searchParams.get('code') + ' ')
  setTimeout(() => process.exit(0), 1000)
}).listen(${BACK}, '127.0.0.1', () => console.log('OPEN ' + ${JSON.stringify(page('STATE'))}.replace('STATE', state)))
`)

  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_there', vendor: 'shell', cwd: `ssh://dev-box${home}`, title: 'There', createdAt: 1 }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_there' } }],
    activeWorkbenchId: 'wb_main',
    settings: { browserLinksInApp: true },
  }))
  app = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env: { ...process.env, HOME: own, PATH: `${bin}:${process.env.PATH}`, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0' } })
  const window = await app.firstWindow({ timeout: 60_000 })
  const text = () => window.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
  const told = async () => (await questionsOf(window).asked()).map((q) => (typeof q === 'string' ? q : JSON.stringify(q))).join(' / ')
  const guests = () => app.evaluate(({ webContents }) => Promise.all(webContents.getAllWebContents().filter((w) => w.getType() === 'webview').map(async (w) => `${w.getURL()} ${await Promise.race([w.executeJavaScript('document.body.innerText').catch(() => ''), new Promise((done) => setTimeout(done, 1000, '(loading)'))])}`)))
  const state = async () => `${(await text()).slice(-500)} | ${await told()} | ${(await guests()).join(' ; ')}`
  const toTerminal = async () => {
    await window.getByRole('tab', { name: /There/ }).first().click()
    await window.locator('.pane .xterm').first().click()
  }
  /** Runs the command there, and opens the page it names. */
  const signIn = async (name) => {
    await toTerminal()
    await window.keyboard.type(`'${process.execPath}' '${join(home, 'sign-in.js')}' ${name}`)
    await window.keyboard.press('Enter')
    const line = window.locator('.pane .xterm-rows > div', { hasText: new RegExp(`OPEN http.*state=${name}`) }).last()
    if (!(await until(async () => (await line.count()) > 0))) throw new Error(`no link: ${await state()}`)
    // A few characters into the address.
    const start = await line.evaluate((el) => {
      const range = document.createRange()
      const cursor = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let node = cursor.nextNode(), before = 0; node; before += node.length, node = cursor.nextNode()) {
        if (before + node.length <= 9) continue
        range.setStart(node, 9 - before)
        range.setEnd(node, 10 - before)
        const of = range.getBoundingClientRect()
        return { x: of.x + of.width / 2, y: of.y + of.height / 2 }
      }
      return null
    })
    await window.mouse.move(start.x, start.y)
    await until(async () => (await window.locator('.pane .term-host').first().getAttribute('title'))?.includes('/authorize'), 5_000)
    await window.keyboard.down('Control')
    await window.mouse.click(start.x, start.y)
    await window.keyboard.up('Control')
  }

  check('a terminal there is ready', await until(async () => /[$#] *$/.test((await text()).trim()), 240_000), await state())
  await signIn('first')
  check('the page opens here', await until(() => asked.join() === 'first', 60_000), await state())
  check('and the port it sends the browser back by leads there by then, for this computer only', listening(BACK).join() === `127.0.0.1:${BACK}`, listening(BACK).join())
  letGo()
  check('the browser gets back to the command there', await until(async () => got() === 'first '), await state())
  check('which answers it', await until(async () => (await guests()).some((g) => g.includes('Signed in there, first'))), await state())
  check('nothing was asked or said', !(await told()), await told())
  check('and that port is closed soon after', await until(async () => !(await answers(BACK)), 40_000))

  const other = createTcp((socket) => socket.end())
  await listen(other, BACK, '127.0.0.1')
  await signIn('second')
  check('with that port in use here, it is said', await until(async () => (await told()).includes(`Signing in returns to port ${BACK} of dev-box, and that port is in use on this computer.`), 60_000), await state())
  check('and the page is not opened', asked.join() === 'first', asked.join())
  await new Promise((done) => other.close(done))
  await questionsOf(window).clear()
  await window.keyboard.press('Control+C')
  await signIn('third')
  check('free again, it opens', await until(() => asked.join() === 'first,third', 60_000), await state())
  letGo()
  check('and ends there', await until(async () => got() === 'first third '), await state())
  check('that port is closed again', await until(async () => !(await answers(BACK)), 40_000))

  // Its session is closed from the app while the page waits: the port goes at once, not after its ten minutes.
  await signIn('fourth')
  check('once more it opens', await until(() => asked.join() === 'first,third,fourth', 60_000), await state())
  check('with its port', await answers(BACK))
  const row = window.locator('.sidebar li', { has: window.locator('.s-title', { hasText: 'There' }) }).first()
  await row.hover()
  await row.locator('.s-remove').click()
  check('closed from the app, the session takes the port with it', await until(async () => !(await answers(BACK)), 10_000), await state())
} catch (error) {
  check('the check runs to its end', false, error instanceof Error ? `${error.stack} ${error.stderr ?? ''}` : String(error))
} finally {
  letGo()
  if (app) check('the app closes by itself', await closeApp(app, 'far-sign-in'))
  // Only what runs in the network this check made.
  const inside = spawnSync('sudo', ['-n', 'ip', 'netns', 'pids', NET], { encoding: 'utf8' }).stdout?.split(/\s+/).filter(Boolean) ?? []
  if (inside.length) spawnSync('sudo', ['-n', 'kill', ...inside])
  spawnSync('sudo', ['-n', 'ip', 'netns', 'del', NET])
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
process.exit(0)
