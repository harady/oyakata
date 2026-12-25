// The first day in a company's network (see .github/workflows/company-network.yml, which sets the
// machine up): only a proxy named in the environment goes out, and it opens HTTPS again with a
// certificate the system trusts. Each step says what the app showed; a step that goes wrong is
// written down and the next one goes on. Run only on a machine set up that way, never on your own.
//
//   node apps/desktop/e2e/company-network/trial.mjs <folder for the results>

import { _electron as electron } from 'playwright-core'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { createServer as createTlsServer } from 'node:tls'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { standInRelay } from '../standInRelay.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const out = resolve(process.argv[2] ?? 'trial')
mkdirSync(out, { recursive: true })
const results = []
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const until = async (ok, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) if (await ok().catch(() => false)) return true
  return false
}
function note(step, ok, detail = '', shot = '') {
  results.push({ step, ok, detail: String(detail).replace(/\s+/g, ' ').trim().slice(0, 400), shot })
  console.log(`${ok === null ? 'NOTE' : ok ? 'PASS' : 'FAIL'} ${step}${detail ? ` (${String(detail).slice(0, 300)})` : ''}`)
}
/** As run, without holding this script up: the stand-in relay runs in it. */
const runAside = (command, args, ms = 60_000) => new Promise((done) => {
  const child = spawn(command, args, { env: process.env })
  let text = ''
  child.stdout.on('data', (d) => (text += d))
  child.stderr.on('data', (d) => (text += d))
  const timer = setTimeout(() => child.kill(), ms)
  child.on('close', (code) => { clearTimeout(timer); done({ code, text: text.trim() }) })
})
const run = (command, args, ms = 120_000) => {
  const r = spawnSync(command, args, { encoding: 'utf8', timeout: ms, env: process.env })
  return { code: r.status, text: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(), error: r.error?.message }
}

// 1. Installing: the installer of the latest release, downloaded through the proxy and installed.
let installed = ''
try {
  const release = run('gh', ['release', 'view', '--repo', 'harady/oyakata', '--json', 'tagName,assets'])
  note('gh reads the latest release through the proxy', release.code === 0, release.code === 0 ? '' : release.text || release.error)
  const setup = release.code === 0 ? JSON.parse(release.text).assets.find((a) => /^Oyakata-Setup-[\d.]+\.exe$/.test(a.name)) : null
  if (setup) {
    const file = join(out, 'setup.exe')
    const got = run('curl.exe', ['-sSL', '--fail', '--ssl-revoke-best-effort', '-o', file, setup.url], 600_000)
    note('the installer downloads through the proxy', got.code === 0 && existsSync(file), got.text)
    if (got.code === 0) {
      const ran = run(file, ['/S'], 600_000)
      installed = join(process.env.LOCALAPPDATA, 'Programs', 'Oyakata', 'Oyakata.exe')
      note('it installs', ran.code === 0 && existsSync(installed), `exit ${ran.code}`)
    }
  }
} catch (err) {
  note('installing', false, err.message)
}
// The installed app, started once as the person would: its first screen, of the whole desktop.
if (installed && existsSync(installed)) {
  const data = join(out, 'installed-data')
  const child = spawn(installed, [], { env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_LANGUAGE: 'en' }, detached: false, stdio: 'ignore' })
  await sleep(25_000)
  const shot = join(out, '1-installed-first-start.png')
  run('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $p = New-Object System.Drawing.Bitmap $b.Width, $b.Height; [System.Drawing.Graphics]::FromImage($p).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $p.Save('${shot}')`])
  note('the installed app starts', child.exitCode === null, '', existsSync(shot) ? '1-installed-first-start.png' : '')
  child.kill()
  run('taskkill.exe', ['/F', '/T', '/IM', 'Oyakata.exe'])
  await sleep(3000)
}

// 2. The same version, unpacked and driven, through the steps of the first day.
const relayBack = await standInRelay()
const relayPort = 8443
const tls = createTlsServer({ cert: readFileSync(join(out, 'relay.pem')), key: readFileSync(join(out, 'relay.key')) }, (socket) => {
  const inner = connect(Number(new URL(relayBack.url).port), '127.0.0.1')
  socket.pipe(inner).pipe(socket)
  socket.on('error', () => inner.destroy())
  inner.on('error', () => socket.destroy())
})
await new Promise((done) => tls.listen(relayPort, '127.0.0.1', done))
// Only the proxy knows the relay's name (see the workflow): directly, the name is not found.
const relayDirect = await runAside('curl.exe', ['-s', '-o', 'NUL', '-w', '%{http_code}', '--max-time', '15', '--noproxy', '*', '-k', `https://relay.test:${relayPort}/`])
const relayThrough = await runAside('curl.exe', ['-s', '-o', 'NUL', '-w', '%{http_code}', '--max-time', '30', '-k', `https://relay.test:${relayPort}/`])
note('the stand-in relay is reached only through the proxy', relayDirect.text === '000' && relayThrough.text !== '000', `directly ${relayDirect.text}, through the proxy ${relayThrough.text}`)
const userData = join(out, 'data')
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, 'relay.json'), JSON.stringify({ url: `https://relay.test:${relayPort}`, invite: 'trial-invitation' }))

const exe = join(appDir, 'dist', 'win-unpacked', 'Oyakata.exe')
// As the person starts it: not with the module folders of the PowerShell 7 this step runs in, which
// Windows PowerShell (the Install button's terminal) cannot load its own commands from.
const appEnv = { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_LANGUAGE: 'en' }
delete appEnv.PSModulePath
const app = await electron.launch({ executablePath: exe, env: appEnv })
const shoot = async (name) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]
    w.webContents.invalidate()
    return (await w.webContents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(out, name), Buffer.from(png, 'base64'))
  return name
}
try {
  const page = await app.firstWindow({ timeout: 60_000 })
  await page.waitForSelector('.sidebar', { timeout: 60_000 })
  await sleep(5000)
  note('the app starts', true, '', await shoot('2-first-screen.png'))

  // The check for updates, from Settings.
  try {
    await page.getByRole('button', { name: 'Settings' }).click()
    const modal = page.locator('.modal.settings')
    await modal.getByRole('button', { name: 'General', exact: true }).click()
    const status = modal.locator('.update-status')
    await modal.getByRole('button', { name: 'Check for updates' }).click()
    await until(async () => /Checking/i.test(await status.innerText()), 10_000)
    const answered = await until(async () => !/Checking/i.test(await status.innerText()), 180_000)
    const said = await status.innerText()
    note('the check for updates answers', answered && !/fail|could not|error/i.test(said), answered ? said : `still ${said} after 2 minutes`, await shoot('3-update-check.png'))
    await page.keyboard.press('Escape')
  } catch (err) {
    note('the check for updates', false, err.message, await shoot('3-update-check.png').catch(() => ''))
  }

  // An agent's Install button: the official installer, run in a terminal, with Enter pressed.
  const screen = async () => (await page.locator('.pane .xterm-rows:visible').first().innerText().catch(() => '')).replace(/\n/g, ' ')
  // Tried with the proxy only in the environment, then also in the system's settings (see the workflow).
  const tryInstall = async (how, shot) => {
    try {
      await page.getByRole('button', { name: 'New session', exact: true }).click()
      await page.locator('.new-page').getByRole('radiogroup', { name: 'Agent' }).getByRole('radio', { name: /Claude/ }).click()
      const next = page.locator('.new-page .agent-next')
      const install = next.getByRole('button', { name: 'Install', exact: true })
      if (!(await until(async () => (await install.count()) === 1, 20_000))) return note(`Install of Claude Code, ${how}`, null, `no Install button: ${await next.innerText().catch(() => '')}`, await shoot(shot))
      await install.click()
      await until(async () => (await screen()).includes('install.ps1'), 30_000)
      await page.locator('.pane .xterm:visible').first().click()
      await page.keyboard.press('Enter')
      const done = await until(async () => /Installation complete|installed successfully|successfully installed|error|failed|could not|unable/i.test(await screen()), 300_000)
      const said = (await screen()).slice(-600)
      note(`Install of Claude Code, ${how}`, done && !/error|failed|could not|unable/i.test(said), said, await shoot(shot))
    } catch (err) {
      note(`Install of Claude Code, ${how}`, false, err.message, await shoot(shot).catch(() => ''))
    }
  }
  await tryInstall('the proxy named in the environment only', '4-install-environment.png')
  if (process.env.TRIAL_SYSTEM_PROXY) {
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
    run('reg.exe', ['add', key, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '1', '/f'])
    run('reg.exe', ['add', key, '/v', 'ProxyServer', '/t', 'REG_SZ', '/d', process.env.TRIAL_SYSTEM_PROXY, '/f'])
    await tryInstall('the proxy also in the system settings', '4-install-system.png')
  }

  // Signing in, once installed: what the agent's own sign-in shows (its addresses left out of the record).
  try {
    await page.getByRole('button', { name: 'New session', exact: true }).click()
    await page.locator('.new-page').getByRole('radiogroup', { name: 'Agent' }).getByRole('radio', { name: /Claude/ }).click()
    const signIn = page.locator('.new-page .agent-next').getByRole('button', { name: 'Sign in', exact: true })
    if (await until(async () => (await signIn.count()) === 1, 30_000)) {
      await signIn.click()
      await sleep(45_000)
      const said = (await screen()).replace(/https?:\/\/\S+/g, '<address>').slice(-500)
      note('the sign-in of Claude Code starts', !/error|failed|could not|unable|ECONN|certificate/i.test(said), said)
    } else note('the sign-in of Claude Code', null, 'no Sign in button')
  } catch (err) {
    note('the sign-in of Claude Code', false, err.message)
  }
  note('the first answer and the usage', null, 'not tried: they need an account signed in, which this machine has none of')

  // The phone's relay, from Settings.
  try {
    await page.getByRole('button', { name: 'Settings' }).click()
    const modal = page.locator('.modal.settings')
    await modal.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()
    await modal.getByRole('checkbox', { name: 'Open Oyakata on the phone' }).check()
    const relayBox = modal.getByRole('checkbox', { name: 'Reach it through the relay too' })
    await relayBox.waitFor({ timeout: 15_000 })
    await relayBox.check()
    const connected = await until(async () => relayBack.computers.length > 0 && (await modal.locator('[data-relay-state="connected"]').count()) === 1, 120_000)
    const state = await modal.locator('[data-relay-state]').first().innerText().catch(() => '')
    note('the phone relay connects through the proxy', connected, `${state} (computers seen by the relay: ${relayBack.computers.length})`, await shoot('5-relay.png'))
    await page.keyboard.press('Escape')
  } catch (err) {
    note('the phone relay', false, err.message, await shoot('5-relay.png').catch(() => ''))
  }
} finally {
  await app.close().catch(() => {})
  tls.close()
  relayBack.relay.close()
}

// 3. What the proxy saw.
const proxyLog = existsSync(join(out, 'proxy.log')) ? readFileSync(join(out, 'proxy.log'), 'utf8') : ''
const hosts = [...new Set(proxyLog.split('\n').map((l) => l.trim()).filter(Boolean))].slice(0, 80)
const table = ['| Step | Result | What it showed | Picture |', '| --- | --- | --- | --- |', ...results.map((r) => `| ${r.step} | ${r.ok === null ? 'note' : r.ok ? 'pass' : 'FAIL'} | ${r.detail.replace(/\|/g, '/')} | ${r.shot} |`)]
const md = `${table.join('\n')}\n\nWhat went through the proxy (method, host, answer):\n\n\`\`\`\n${hosts.join('\n')}\n\`\`\`\n`
writeFileSync(join(out, 'results.md'), md)
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, `\n## The trial\n\n${md}`, { flag: 'a' })
process.exit(0)
