// Run only on a fresh GitHub-hosted Windows runner. What of the computer changes when Oyakata is installed,
// opened, used with several agents, closed and uninstalled: files of the user, the registry, scheduled
// tasks, services, open ports. Someone who has settings of their own for many tools is set up first.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, lstatSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'
import { standInModels } from './standInModels.mjs'

const pty = createRequire(import.meta.url)('node-pty')
const { RUNNER_ENVIRONMENT, GITHUB_ACTIONS, CHECK_ROOT: root, APPDATA, LOCALAPPDATA } = process.env
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted' && process.platform === 'win32' && root)
const home = homedir()
const slash = (path) => path.replaceAll('\\', '/')
const data = join(APPDATA, 'Oyakata')
const installed = join(LOCALAPPDATA, 'Programs', 'oyakata')
const exe = join(installed, 'Oyakata.exe')
const project = join(home, 'example-shop')
const shots = join(root, 'shots')
mkdirSync(shots, { recursive: true })
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ci$|oyakata_|node_|github_|gh_|actions_|runner_|claude|codex|anthropic|openai)/i.test(name)))
Object.assign(env, { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', DO_NOT_TRACK: '1', OYAKATA_LANGUAGE: 'en' })
const run = (file, args, timeout = 180000) => spawnSyncHidden(file, args, { env, encoding: 'utf8', timeout, maxBuffer: 1e9 })
const powershell = (line) => String(run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ' + line]).stdout ?? '')
const cmd = (line, cwd = home, timeout = 120000) => {
  const ran = spawnSyncHidden('cmd.exe', ['/d', '/s', '/c', `"${line}"`], { cwd, env, encoding: 'utf8', timeout, windowsVerbatimArguments: true })
  return `${ran.stdout ?? ''}${ran.stderr ?? ''}`.trim()
}
const put = (file, content) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2))
}
async function until(test, reason, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(250)) {
    const found = await test()
    if (found) return found
  }
  throw Error(reason)
}
let stepNow = 'setting up'
async function step(name, act) {
  console.log(`\n--- ${name}`)
  stepNow = name
  try {
    return await act()
  } catch (err) {
    console.log(`STOPPED: ${String(err?.message ?? err).slice(0, 1200)}`)
  }
}

// ---- What they had: settings for many tools, all their own.
const models = await standInModels()
mkdirSync(project)
cmd('git config --global user.name Example && git config --global user.email example@example.com && git init -q -b main', project)
put(join(project, 'CLAUDE.md'), 'The project word is PROJECT-NOTE.\n')
put(join(project, 'AGENTS.md'), 'The project word is PROJECT-NOTE.\n')
cmd('git add -A && git commit -q -m Start', project)
const own = {
  '.claude/settings.json': { env: { ANTHROPIC_BASE_URL: models.url, ANTHROPIC_AUTH_TOKEN: 'stand-in' }, model: 'claude-sonnet-5-6', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo done' }] }] } },
  '.claude/CLAUDE.md': 'Mine.\n',
  '.codex/config.toml': `model = "gpt-6.2-sol"\nmodel_provider = "standin"\n\n[model_providers.standin]\nname = "Stand-in"\nbase_url = "${models.url}/v1"\nwire_api = "responses"\nexperimental_bearer_token = "stand-in"\n\n[projects.'${project}']\ntrust_level = "trusted"\n`,
  '.codex/AGENTS.md': 'Mine.\n',
  '.grok/hooks/mine.json': { hooks: {} },
  '.grok/config.toml': '# mine\n',
  '.gemini/settings.json': { theme: 'Default' },
  '.gemini/GEMINI.md': 'Mine.\n',
  '.gemini/antigravity-cli/settings.json': {},
  '.config/opencode/opencode.json': { $schema: 'https://opencode.ai/config.json' },
  '.config/opencode/AGENTS.md': 'Mine.\n',
  '.copilot/mcp-config.json': { mcpServers: {} },
  '.cursor/hooks.json': { version: 1, hooks: {} },
  '.cursor/cli-config.json': { version: 1 },
  '.qwen/settings.json': {},
  '.kimi/config.toml': '# mine\n',
  '.factory/settings.json': {},
  '.config/goose/config.yaml': '# mine\n',
  '.config/crush/crush.json': {},
  '.agents/skills/mine/SKILL.md': '---\nname: mine\ndescription: Mine\n---\nMine.\n',
  '.bashrc': '# mine\n',
  '.profile': '# mine\n',
  'Documents/PowerShell/Microsoft.PowerShell_profile.ps1': '# mine\n',
  'Documents/WindowsPowerShell/Microsoft.PowerShell_profile.ps1': '# mine\n',
  '.ssh/config': '# mine\n',
}
for (const [name, content] of Object.entries(own)) put(join(home, name), content)
put(join(home, '.claude.json'), { hasCompletedOnboarding: true, theme: 'dark', projects: { [project]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true }, [slash(project)]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } })
const hashOf = (file) => existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : 'gone'
const ownNames = [...Object.keys(own), '.gitconfig', 'example-shop/CLAUDE.md', 'example-shop/AGENTS.md', 'example-shop/.git/config']
const ownBefore = Object.fromEntries(ownNames.map((name) => [name, hashOf(join(home, name))]))

// ---- Looking at the computer.
function files() {
  const found = new Map()
  const walk = (path, name) => {
    let list
    try { list = readdirSync(path, { withFileTypes: true }) } catch { return }
    for (const one of list) {
      const at = name ? `${name}/${one.name}` : one.name
      if (/^AppData\/Local\/(npm-cache|Microsoft\/(Windows|Edge)|Packages|pnpm)|^(\.cargo|\.rustup|\.nuget|\.dotnet|\.gradle|\.m2|actions-runner|runners)(\/|$)|^AppData\/Local\/Temp\/runner|^ntuser|^NTUSER/i.test(at)) continue
      if (one.isDirectory()) { found.set(at + '/', 'folder'); walk(join(path, one.name), at) }
      else try { const s = lstatSync(join(path, one.name)); found.set(at, `${s.size}:${s.mtimeMs}`) } catch {}
    }
  }
  walk(home, '')
  for (const [name, path] of [['ProgramData', 'C:\\ProgramData\\Oyakata'], ['StartAll', 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu'], ['Public', 'C:\\Users\\Public']]) walk(path, `<${name}>`)
  return found
}
function registry() {
  const found = new Set()
  for (const [i, key] of ['HKCU', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM\\SOFTWARE\\Classes', 'HKLM\\SYSTEM\\CurrentControlSet\\Services', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'].entries()) {
    const file = join(root, `reg-${i}.txt`)
    run('reg.exe', ['export', key, file, '/y'])
    if (!existsSync(file)) continue
    let at = ''
    for (const line of readFileSync(file, 'utf16le').replace(/\\\r\n\s*/g, '').split('\r\n')) {
      if (line.startsWith('[')) { at = line; found.add(line) }
      else if (line.trim()) found.add(`${at} ${line.slice(0, 400)}`)
    }
  }
  return found
}
const listens = () => powershell(`$p=@{}; Get-CimInstance Win32_Process | % { $p[[int]$_.ProcessId]=$_ }
Get-NetTCPConnection -State Listen | % { "TCP $($_.LocalAddress) $(if($_.LocalPort -ge 49152){'(random)'}else{$_.LocalPort}) $($p[[int]$_.OwningProcess].Name)" }
Get-NetUDPEndpoint | % { "UDP $($_.LocalAddress) $(if($_.LocalPort -ge 49152){'(random)'}else{$_.LocalPort}) $($p[[int]$_.OwningProcess].Name)" }`).split(/\r?\n/).filter(Boolean)
const programs = () => powershell(`Get-CimInstance Win32_Process | ? { $_.Name -match 'oyakata|claude|codex|grok|agy|copilot|opencode|gemini|elevate' -or $_.CommandLine -match 'oyakata' } | % { "$($_.ProcessId) < $($_.ParentProcessId) $($_.Name) $([string]$_.CommandLine)" }`).split(/\r?\n/).filter((one) => one && !/what-changes|powershell/i.test(one)).map((one) => one.slice(0, 260))
const look = () => ({
  files: files(), registry: registry(), listens: listens(),
  tasks: new Set(cmd('schtasks /query /fo csv /nh').split(/\r?\n/).map((one) => one.split(',')[0])),
})
const NOISE = /MuiCache|\\Explorer\\(UserAssist|SessionInfo|FeatureUsage|RecentDocs|StreamMRU)|\\Notifications\\Settings\\Windows|CloudStore|SystemCertificates|\\bam\\|\\Tcpip|\\W32Time|\\PushNotifications|\\DeliveryOptimization|\\IrisService|\\ContentDeliveryManager|\\Search\\/i
function compare(name, before, after) {
  console.log(`\n================ ${name}`)
  const isOurs = (at) => /^AppData\/(Roaming\/Oyakata|Local\/(Programs\/oyakata|Oyakata|oyakata-updater))\//i.test(at)
  const groups = new Map()
  const lines = []
  for (const [at, mark] of after.files) {
    const was = before.files.get(at)
    if (was === mark) continue
    if (isOurs(at)) {
      const key = at.split('/').slice(0, 4).join('/')
      groups.set(key, (groups.get(key) ?? 0) + 1)
    } else if (mark !== 'folder' || !was) lines.push(`${was ? 'changed' : 'new    '} ${at}`)
  }
  for (const at of before.files.keys()) if (!after.files.has(at)) (isOurs(at) ? (groups.set('GONE ' + at.split('/').slice(0, 4).join('/'), 1)) : lines.push(`gone    ${at}`))
  console.log(`Oyakata's own folders: ${[...groups].map(([key, n]) => `${key} (${n})`).join('; ') || 'nothing'}`)
  // A folder with much in it is told as one line.
  const shown = new Map()
  for (const line of lines) {
    const key = line.split('/').slice(0, 6).join('/')
    shown.set(key, [...(shown.get(key) ?? []), line])
  }
  for (const [key, all] of shown) for (const line of all.length > 8 ? [`${key}/…  (${all.length})`] : all) console.log('  file ' + line)
  for (const line of after.registry) if (!before.registry.has(line) && !NOISE.test(line)) console.log('  reg + ' + line.slice(0, 330))
  for (const line of before.registry) if (!after.registry.has(line) && !NOISE.test(line)) console.log('  reg - ' + line.slice(0, 330))
  for (const one of after.tasks) if (!before.tasks.has(one)) console.log('  task + ' + one)
  const had = [...before.listens]
  for (const one of after.listens) { const at = had.indexOf(one); if (at >= 0) had.splice(at, 1); else console.log('  listens + ' + one) }
  console.log('  their own settings: ' + (ownNames.filter((one) => hashOf(join(home, one)) !== ownBefore[one]).join(', ') || 'all as they were'))
}

// Which step makes the temporary files that are named by a number alone.
const temp = join(LOCALAPPDATA, 'Temp')
const seenTemp = new Set(readdirSync(temp))
setInterval(() => {
  for (const name of readdirSync(temp)) {
    if (seenTemp.has(name)) continue
    seenTemp.add(name)
    if (!/^[0-9a-f]{8}-[0-9a-f-]{27}\.tmp$|^[a-z0-9]{8}$/i.test(name)) continue
    const step = stepNow
    setTimeout(() => {
      let what = 'gone'
      try { const at = join(temp, name); what = lstatSync(at).isDirectory() ? 'folder: ' + readdirSync(at).join(' ') : `${lstatSync(at).size} bytes ${readFileSync(at).subarray(0, 24).toString('latin1').replace(/[^ -~]/g, '.')}` } catch (err) { what = err.code }
      console.log(`TEMP [${step}] ${name}: ${what}`)
    }, 1500)
  }
}, 200).unref()

// ---- Each agent alone first: what it writes by itself.
const AGENTS = ['claude', 'codex', 'grok', 'agy', 'copilot', 'opencode', 'gemini'].filter((name) => {
  const at = run('where.exe', [name]).stdout.split(/\r?\n/)[0]
  console.log(`${name}: ${at || 'not here'}`)
  return at
})
const start = look()
await step('Each agent alone', async () => {
  for (const name of AGENTS) {
    const p = pty.spawn('cmd.exe', ['/d', '/c', name], { cols: 140, rows: 45, cwd: project, env })
    let said = ''
    let over = false
    p.onData((d) => (said += d))
    p.onExit(() => (over = true))
    stepNow = 'alone: ' + name
    await wait(20000)
    console.log(`${name}: ${JSON.stringify(said.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\s+/g, ' ').slice(0, 300))}`)
    for (let i = 0; i < 3 && !over; i++) { p.write('\x03'); await wait(700) }
    if (!over) p.kill()
    await wait(1500)
  }
})
const alone = look()
console.log([...alone.files.keys()].filter((at) => !start.files.has(at) && at.split('/').length <= 3).join(', ').slice(0, 6000))
for (const name of ownNames) ownBefore[name] = hashOf(join(home, name))

assert.equal(run(join(root, 'setup.exe'), ['/S']).status, 0, 'Silent installation failed')
await wait(5000)
const setUp = look()
compare('Installed', alone, setUp)

let browser, page
async function open() {
  const app = spawnHidden(exe, ['--remote-debugging-port=9222', '--remote-debugging-address=127.0.0.1'], { env, cwd: home, stdio: 'ignore', detached: true })
  app.unref()
  await until(async () => !!(browser = await chromium.connectOverCDP('http://127.0.0.1:9222').catch(() => null)), 'The installed app did not open')
  await until(() => (page = browser.contexts()[0].pages().find((one) => !/^$|^about:blank$|\/previous\.html$/.test(one.url()))), 'The window did not open')
  page.setDefaultTimeout(20000)
  return app
}
stepNow = 'opening'
let app = await open()
// One left open for another folder stays beside it.
let form = page.locator('.new-page')
await form.waitFor()
await wait(45000)
const opened = look()
compare('Opened for the first time, nothing done', setUp, opened)
console.log(programs().join('\n'))

let count = 0
const shot = (name) => page.screenshot({ path: join(shots, `${String(++count).padStart(2, '0')}-${name}.png`) }).catch(() => {})
const VENDOR = { agy: 'antigravity' }
await step('Agents offered', async () => console.log(await form.locator('.agent[data-vendor]').evaluateAll((all) => all.map((one) => one.dataset.vendor).join(', '))))
for (const name of AGENTS) {
  for (const [kind, button] of [['chat', /^Start chat/], ['terminal', /Start in (the|a) terminal|^Start(?! chat)/]]) {
    await step(`${name} in a ${kind}`, async () => {
      // As the docs say: the program given a folder opens the page for it.
      run(exe, [project], 30000)
      form = page.locator('.new-page:visible').filter({ hasText: 'example-shop' }).last()
      await form.waitFor()
      await wait(1500)
      await form.locator(`.agent[data-vendor="${VENDOR[name] ?? name}"]`).click()
      await wait(1500)
      await form.locator('textarea').fill(`Say hello to ${name}`)
      await shot(`new-${name}-${kind}`)
      console.log((await form.locator('.new-foot').innerText()).replace(/\s+/g, ' ').slice(0, 300))
      await form.getByRole('button', { name: button }).first().click()
      const trust = page.getByRole('button', { name: /trust/i }).last()
      if (await trust.waitFor({ timeout: 3000 }).then(() => true, () => false)) await trust.click()
      await wait(15000)
      await shot(`started-${name}-${kind}`)
    })
  }
}
await step('What runs', async () => {
  console.log(JSON.stringify(JSON.parse(readFileSync(join(data, 'state.json'), 'utf8')).sessions.map(({ vendor, chatOnly, cwd }) => ({ vendor, chatOnly, cwd }))))
  console.log(programs().join('\n'))
})
const used = look()
compare('Used: each agent once as a chat and once in a terminal', opened, used)

await step('Closed', async () => {
  await page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  await until(() => app.exitCode !== null, 'The app did not quit', 60)
  await browser.close().catch(() => {})
  await wait(8000)
  console.log('Still running:\n' + programs().join('\n'))
})
const closed = look()
compare('Closed completely', used, closed)

console.log('Uninstaller: ' + run(join(installed, 'Uninstall Oyakata.exe'), ['/S']).status)
await until(() => !existsSync(exe), 'The app is still there').catch((err) => console.log(err.message))
await wait(15000)
console.log('Still running:\n' + programs().join('\n'))
const removed = look()
compare('Uninstalled: what is different from before it was installed', alone, removed)
await step('Left in its data folder', () => console.log(readdirSync(data).join(', ')))
await step('Files that name it', () => {
  for (const [at, mark] of removed.files) {
    if (mark === 'folder' || alone.files.get(at) === mark || /^AppData\/Roaming\/Oyakata/.test(at) || Number(mark.split(':')[0]) > 5e6) continue
    const text = readFileSync(join(home, at), 'latin1')
    const where = text.search(/oyakata/i)
    if (where >= 0) console.log(`${at}: …${JSON.stringify(text.slice(Math.max(0, where - 100), where + 140))}…`)
  }
})
models.close()
process.exit(0)
