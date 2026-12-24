// Run only on a fresh GitHub-hosted runner, Windows or Linux (.github/workflows/windows-installed.yml).
// An older published version is installed and used (a chat, two workbenches, an unsent draft, a setting,
// a scheduled task, a bot where the version has bots, a paired phone), then a much newer installer is run
// over it, as winget, apt or a person who skipped many versions would. Everything made must still be there.
// From 0.3.3 on, the older one is then installed over the newer one, used with what only the newer one
// knows in its files, and brought up to date again: that must still be there too.
// The app uses its everyday folders here. CHECK_ROOT holds the two installers: old and new, .exe or .deb.
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'

const { RUNNER_ENVIRONMENT, GITHUB_ACTIONS, CHECK_ROOT: root, APPDATA, LOCALAPPDATA, HOME } = process.env
const windows = process.platform === 'win32'
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted' && root)
assert(process.env.OYAKATA_HIDDEN === '1')
const data = windows ? join(APPDATA, 'Oyakata') : join(HOME, '.config', 'Oyakata')
const work = join(root, 'sample')
assert(!existsSync(data), 'Expected a clean runner')
mkdirSync(work, { recursive: true })
const phonePort = 47_931
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(node_|git_|github_|gh_|actions_|runner_)/i.test(name)))
if (windows) {
  // Only Windows programs on PATH, as for windows-installed.mjs: the agent stand-in refuses developer tools.
  for (const name of Object.keys(env)) if (/^path$/i.test(name)) delete env[name]
  const { SystemRoot } = process.env
  env.PATH = [join(SystemRoot, 'System32'), join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0'), SystemRoot].join(';')
}
env.CODEX_HOME = join(root, 'codex')
env.OYAKATA_MOBILE_PORT = String(phonePort)
const run = (file, args) => spawnSyncHidden(file, args, { env, stdio: 'ignore', timeout: 180_000 }).status
const ask = (file, args) => spawnSyncHidden(file, args, { encoding: 'utf8', timeout: 60_000 }).stdout.trim()
const installed = join(LOCALAPPDATA ?? '', 'Programs', 'oyakata')
let exe = join(installed, 'Oyakata.exe')
function install(name, updated) {
  if (windows) return assert.equal(run(join(root, `${name}.exe`), updated ? ['/S', '--updated'] : ['/S']), 0, `The ${name} installer failed`)
  const file = join(root, `${name}.deb`)
  assert.equal(run('sudo', ['apt-get', 'install', '-y', '--allow-downgrades', file]), 0, `The ${name} package did not install`)
  const files = ask('dpkg', ['-L', ask('dpkg-deb', ['-f', file, 'Package'])]).split('\n')
  exe = files.find((path) => /^\/opt\/[^/]+\/(@oyakata)?oyakata(desktop)?$/i.test(path))
  assert(exe, `No program among: ${files.filter((path) => path.startsWith('/opt/')).slice(0, 40).join(' ')}`)
}
const version = () => windows
  ? ask('powershell.exe', ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${exe}').VersionInfo.ProductVersion`])
  : ask('dpkg-query', ['-W', '-f=${Version}', ask('dpkg-deb', ['-f', join(root, 'old.deb'), 'Package'])])
const read = (name) => JSON.parse(readFileSync(join(data, name), 'utf8'))
async function until(test, reason, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(250)) if (await test()) return
  throw Error(reason)
}

async function visit(check) {
  // The packaged app has no Node inspector. Connect to its renderer on loopback.
  const app = spawnHidden(exe, ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'], { env, stdio: ['ignore', 'ignore', 'pipe'] })
  let log = ''
  app.stderr.on('data', (chunk) => { log = (log + chunk).slice(-16384) })
  const port = () => log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1]
  let browser, page
  try {
    await until(port, 'The installed app did not open')
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + port())
    const context = browser.contexts()[0]
    // A first start can open a hidden page (previous.html) that closes again on its own. Wait for the window's own page.
    await until(() => (page = context.pages().find((one) => !/^$|^about:blank$|\/previous\.html$/.test(one.url()))), 'The window did not open')
    page.setDefaultTimeout(30_000)
    await page.locator('.sidebar').waitFor()
    await check(page)
  } catch (error) {
    console.log('On screen:', JSON.stringify((await page?.locator('body').innerText().catch(() => ''))?.slice(0, 2000)))
    throw error
  } finally {
    try {
      await page?.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
      await until(() => app.exitCode !== null, 'App did not quit')
    } finally {
      await browser?.close()
      if (app.exitCode === null) app.kill()
    }
  }
}

const phone = (path, options) => fetch(`http://127.0.0.1:${phonePort}${path}`, options)
const answer = 'Hello from the sample chat!'
const draft = 'Not sent yet: check the release notes'
const chat = join(import.meta.dirname, 'windows-chat.ps1')
const shell = windows ? 'powershell.exe' : 'pwsh'

install('old', false)
const before = version()
mkdirSync(data, { recursive: true })
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  settings: { commands: { codex: `${shell} -NoProfile -NonInteractive -File "${chat}"` }, trustedFolders: [work], updateChannel: 'latest', terminalFontSize: 17, theme: 'dark' },
  sessions: [{ id: 's_shell', vendor: 'shell', title: 'Kept shell', cwd: work, createdAt: 1 }],
  workbenches: [
    { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } },
    { id: 'wb_second', name: 'Second bench', layout: { kind: 'pane', id: 'p_2', sessionId: 's_shell' } },
  ],
  activeWorkbenchId: 'wb_main',
}))

let token = ''
let sidebarWidth = ''
let hasBots = false
await visit(async (page) => {
  await page.locator('.sidebar').getByRole('button', { name: /New session$/ }).first().click()
  const form = page.locator('.new-page')
  await form.getByRole('radio', { name: /^Codex/ }).click()
  await form.locator('.pick-item[title]', { hasText: 'sample' }).click()
  await form.locator('textarea').fill('Say hello')
  await form.getByRole('button', { name: /Start chat/ }).click()
  await page.getByText(answer, { exact: true }).first().waitFor({ timeout: 120_000 })
  await page.locator('.chat .composer-box textarea').fill(draft)
  // The width of the sidebar is kept by the window itself (not in the saved state), where an update could lose it.
  const resizer = page.locator('.sidebar-resizer')
  if (await resizer.count()) {
    const box = await resizer.boundingBox()
    await page.mouse.move(box.x + 2, box.y + 50)
    await page.mouse.down()
    await page.mouse.move(box.x + 92, box.y + 50, { steps: 5 })
    await page.mouse.up()
    sidebarWidth = await resizer.getAttribute('aria-valuenow')
    assert(sidebarWidth && sidebarWidth !== '240', 'The sidebar was not made wider')
  }

  const saved = await page.evaluate((cwd) => window.oyakata.saveScheduledTask({
    id: 'sched-kept', name: 'Kept task', enabled: true, schedule: { kind: 'manual' }, vendor: 'shell', cwd, prompt: 'echo kept', createdAt: Date.now(),
  }), work)
  console.log('Scheduled task saved:', JSON.stringify(saved))
  await until(async () => (await page.evaluate(() => window.oyakata.scheduledTasks())) && existsSync(join(data, 'scheduled-tasks.json')), 'The task was not saved')

  hasBots = await page.evaluate(() => !!window.oyakata.createBot)
  if (hasBots) {
    const made = await page.evaluate((cwd) => window.oyakata.createBot({ name: 'Keeper', role: 'Keep the notes.', projects: [cwd], vendor: 'codex' }), work)
    assert(made.ok, `The bot was not made: ${made.error}`)
  }

  const status = await page.evaluate(() => window.oyakata.mobileOpen(true))
  assert(status.open, `The phone page did not open: ${status.error}`)
  const { code } = await page.evaluate(() => window.oyakata.mobilePair())
  const paired = await phone('/api/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Kept phone' }) })
  assert.equal(paired.status, 200, 'The phone was not paired')
  token = (await paired.json()).token
  // Give the page time to write what was typed and arranged.
  await wait(3000)
})

const oldState = read('state.json')
const oldTasks = read('scheduled-tasks.json').tasks
const oldBots = hasBots ? read('bots.json') : null
const oldPhones = read('mobile-devices.json')
assert.equal(oldState.sessions.length, 2, 'The older version did not keep both sessions')
console.log(`${before}: ${oldState.sessions.length} sessions, ${oldState.workbenches.length} workbenches, ${oldTasks.length} task, ${hasBots ? 'a bot' : 'no bots in this version'}, ${oldPhones.length} phone`)

install('new', true)
const after = version()
assert.notEqual(after, before, 'The version did not change')

/** Every value the older version saved must still be there; the newer one may add to it. */
function kept(older, newer, at) {
  if (older === null || typeof older !== 'object') return void assert.deepEqual(newer, older, `${at} changed`)
  assert(newer && typeof newer === 'object', `${at} is gone`)
  for (const [key, value] of Object.entries(older)) kept(value, newer[key], `${at}.${key}`)
}
/** Fields that move on by themselves while the app is used. */
const steady = (session) => Object.fromEntries(Object.entries(session).filter(([key]) => ['id', 'vendor', 'title', 'cwd', 'createdAt', 'providerSessionId', 'model'].includes(key)))
const byId = (list, id) => list.find((item) => item.id === id)

const problems = []
const check = async (label, test) => {
  try {
    await test()
    console.log('PASS', label)
  } catch (error) {
    problems.push(label)
    console.log('FAIL', label, '-', error.message.slice(0, 600))
  }
}

await visit(async (page) => {
  await check('the chat shows its earlier answer', () => page.getByText(answer, { exact: true }).first().waitFor({ timeout: 60_000 }))
  await check('the unsent draft is in the box', () => until(async () => (await page.locator('.chat .composer-box textarea').inputValue()) === draft, 'The draft is not there', 30))
  await check('the theme is kept', async () => assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark'))
  if (sidebarWidth) await check('the sidebar keeps its width', () => until(async () => (await page.locator('.sidebar-resizer').getAttribute('aria-valuenow')) === sidebarWidth, `The sidebar is not ${sidebarWidth} wide`, 30))
  await check('the scheduled task is listed', async () => assert(JSON.stringify(await page.evaluate(() => window.oyakata.scheduledTasks())).includes('Kept task')))
  if (hasBots) await check('the bot is listed', async () => assert(JSON.stringify(await page.evaluate(() => window.oyakata.bots())).includes('Keeper')))
  await check('the phone is still paired', async () => {
    const status = await page.evaluate(() => window.oyakata.mobileOpen(true))
    assert(status.open, status.error)
    const sessions = await phone('/api/sessions', { headers: { authorization: `Bearer ${token}` } })
    assert.equal(sessions.status, 200)
  })
  await check('no saved file was found unreadable', async () => assert.deepEqual(await page.evaluate(() => window.oyakata.savedFileProblems?.() ?? []), []))
  await check('the conversation goes on', async () => {
    const box = page.locator('.chat .composer-box textarea')
    await box.fill('Say hello')
    await box.press('Enter')
    await until(async () => (await page.getByText(answer, { exact: true }).count()) === 2, 'No second answer', 120)
  })
  await check('the shell takes a command', async () => {
    await page.locator('.sidebar').getByText('Second bench', { exact: true }).first().click()
    const rows = page.locator('.pane .xterm-rows').first()
    await rows.waitFor()
    await until(async () => /[>$#]\s*$/.test((await rows.innerText()).trimEnd()), 'The shell shows no prompt', 60)
    await page.locator('.pane .xterm').first().click()
    await page.keyboard.type(windows ? 'echo ("still" + "-here")' : "echo still''-here")
    await page.keyboard.press('Enter')
    await until(async () => (await rows.innerText()).includes('still-here'), 'The command did not answer', 30)
  })
  await wait(3000)
})

const newState = read('state.json')
await check('the sessions are kept', () => {
  for (const session of oldState.sessions) kept(steady(session), byId(newState.sessions, session.id), `session ${session.title}`)
})
await check('the workbenches are kept', () => {
  for (const bench of oldState.workbenches) kept(bench, byId(newState.workbenches, bench.id), `workbench ${bench.name}`)
})
await check('the settings are kept', () => kept(oldState.settings, newState.settings, 'settings'))
await check('the scheduled task is saved as it was', () => kept(oldTasks, read('scheduled-tasks.json').tasks, 'tasks'))
if (hasBots) await check('the bot is saved as it was', () => kept(oldBots, read('bots.json'), 'bots'))
await check('the paired phone is saved as it was', () => {
  for (const device of oldPhones) {
    const { lastSeenAt: _moves, ...same } = device
    kept(same, byId(read('mobile-devices.json'), device.id), `phone ${device.name}`)
  }
})

const text = (name) => existsSync(join(data, name)) ? read(name) : undefined
if (before.localeCompare('0.3.3', 'en', { numeric: true }) >= 0) {
  // What the newer version may have saved: a workbench put away whole, items in line, a task in a chat with a
  // run it skipped for a reason the older one does not know, and a message queued in a chat.
  const at = Date.now()
  const chatId = oldState.sessions.find((session) => session.vendor === 'codex').id
  const now = read('state.json')
  now.sessions.push({ id: 's_away', vendor: 'shell', title: 'Put away', cwd: work, createdAt: 2, archived: true, archivedAt: at })
  now.archivedWorkbenches = [{ id: 'wb_away', name: 'Put away whole', layout: { kind: 'pane', id: 'p_9', sessionId: 's_away' }, archivedAt: at }]
  writeFileSync(join(data, 'state.json'), JSON.stringify(now))
  const item = (n, more) => ({ n, title: `Item ${n}`, state: 'planned', owner: 'person', links: { sessions: [], urls: [] }, log: [], createdAt: at, updatedAt: at, ...more })
  writeFileSync(join(data, 'items.json'), JSON.stringify({ lastN: 3, items: [item(1), item(2, { after: 1 }), item(3, { after: 2 })] }))
  const tasks = read('scheduled-tasks.json')
  tasks.tasks.push({ id: 'sched-chat', name: 'In a chat', enabled: true, schedule: { kind: 'manual' }, vendor: 'codex', prompt: 'Say hello', createdAt: at, chat: { sessionId: chatId, until: at + 30 * 86_400_000, folder: work } })
  tasks.runs = { ...tasks.runs, 'sched-kept': [{ taskId: 'sched-kept', dueAt: at, at, status: 'skipped-apart' }] }
  writeFileSync(join(data, 'scheduled-tasks.json'), JSON.stringify(tasks))
  writeFileSync(join(data, 'queued-messages.json'), JSON.stringify({ 's_gone': { messages: [{ text: 'Queued', vendor: 'claude' }] } }))
  const noProblems = async (page) => assert.deepEqual(await page.evaluate(() => window.oyakata.savedFileProblems?.() ?? []), [])
  const names = ['state.json', 'items.json', 'scheduled-tasks.json', 'queued-messages.json']
  await visit(async (page) => {
    await check('the newer version reads what only it knows', async () => {
      await noProblems(page)
      assert(JSON.stringify(await page.evaluate(() => window.oyakata.scheduledTasks())).includes('In a chat'))
      await until(() => page.getByRole('region', { name: 'Archived' }).count(), 'The archive is not listed', 30)
    })
    await wait(3000)
  })
  const saved = Object.fromEntries(names.map((name) => [name, text(name)]))
  const same = () => {
    const { sessions, workbenches, settings, archivedWorkbenches } = text('state.json')
    for (const session of saved['state.json'].sessions) kept(steady(session), byId(sessions, session.id), `session ${session.title}`)
    for (const { usedAt: _moves, ...bench } of saved['state.json'].workbenches) kept(bench, byId(workbenches, bench.id), `workbench ${bench.name}`)
    kept(saved['state.json'].settings, settings, 'settings')
    kept(saved['state.json'].archivedWorkbenches, archivedWorkbenches, 'the archived workbench')
    kept(saved['items.json'], text('items.json'), 'items')
    kept(saved['queued-messages.json'], text('queued-messages.json'), 'queued messages')
    for (const one of saved['scheduled-tasks.json'].tasks) kept(one, byId(text('scheduled-tasks.json').tasks, one.id), `task ${one.name}`)
    kept(saved['scheduled-tasks.json'].runs, text('scheduled-tasks.json').runs, 'runs')
  }
  install('old', true)
  await check('the older version can be put back', () => assert.equal(version(), before))
  await visit(async (page) => {
    // The bench of the shell was the last one used.
    await page.locator('.sidebar').getByText('Main', { exact: true }).first().click()
    await check('back in the older version, the chat shows its answers', () => page.getByText(answer, { exact: true }).first().waitFor({ timeout: 60_000 }))
    await check('the older version finds no saved file unreadable', () => noProblems(page))
    // Tasks of a chat came with 0.3.4.
    if (before.localeCompare('0.3.4', 'en', { numeric: true }) < 0) await check('the older version does not take up the task of a chat, which it does not know', async () => assert(!JSON.stringify(await page.evaluate(() => window.oyakata.scheduledTasks())).includes('In a chat')))
    // It writes its files: a task and the state, both with what it does not know in them.
    await page.evaluate((cwd) => window.oyakata.saveScheduledTask({ id: 'sched-back', name: 'Made when back', enabled: true, schedule: { kind: 'manual' }, vendor: 'shell', cwd, prompt: 'echo back', createdAt: Date.now() }), work)
    await page.locator('.sidebar').getByText('Second bench', { exact: true }).first().click()
    await page.locator('.chat .composer-box textarea, .pane .xterm').first().waitFor()
    await wait(3000)
  })
  await check('the older version leaves all of it in the files', same)
  install('new', true)
  await visit(async (page) => {
    await check('up to date again, all of it is shown', async () => {
      await noProblems(page)
      const listed = JSON.stringify(await page.evaluate(() => window.oyakata.scheduledTasks()))
      assert(listed.includes('In a chat') && listed.includes('Made when back'), listed.slice(0, 400))
      await until(() => page.getByRole('region', { name: 'Archived' }).count(), 'The archive is not listed', 30)
    })
    await wait(3000)
  })
  await check('up to date again, all of it is in the files', same)
}

// These came after 0.1.32. A copy of ping.exe stands for what is still running.
const later = windows && after.localeCompare('0.1.32.0', 'en', { numeric: true }) > 0
const stands = async (path) => {
  copyFileSync(join(process.env.SystemRoot, 'System32', 'PING.EXE'), path)
  const child = spawnHidden(path, ['-t', '127.0.0.1'], { env, stdio: 'ignore' })
  await wait(1000)
  assert(child.exitCode === null, 'What stands for a running program ended')
  return child
}
if (later) await check('an update ends a single process still running from its folder', async () => {
  const one = await stands(join(installed, 'one.exe'))
  try {
    // As when started from the desktop: with PowerShell 7's own module path the installer looks by the app's name instead.
    const plain = Object.fromEntries(Object.entries(env).filter(([name]) => !/^psmodulepath$/i.test(name)))
    assert.equal(spawnSyncHidden(join(root, 'new.exe'), ['/S', '--updated'], { env: plain, stdio: 'ignore', timeout: 180_000 }).status, 0, 'The installer failed')
    await until(() => one.exitCode !== null || one.signalCode !== null, 'It still runs', 5)
    assert(existsSync(exe), 'The program is gone')
  } finally {
    one.kill()
  }
})
if (later) await check('the uninstaller removes nothing while a session host it cannot ask still runs', async () => {
  const runtime = join(LOCALAPPDATA, 'Oyakata', 'host', 'runtime-electron-check')
  mkdirSync(runtime, { recursive: true })
  const host = await stands(join(runtime, 'oyakata-host.exe'))
  try {
    assert.equal(run(join(installed, 'Uninstall Oyakata.exe'), ['/S']), 0, 'Uninstaller failed')
    // It goes on in a copy of itself.
    await wait(1000)
    await until(() => !/Un_\w+\.exe/i.test(ask('tasklist.exe', ['/FO', 'CSV', '/NH'])), 'The uninstaller did not end', 90)
    assert(existsSync(exe) && existsSync(join(runtime, 'oyakata-host.exe')), 'Files were removed')
    assert(host.exitCode === null && host.signalCode === null, 'It was ended')
  } finally {
    host.kill()
  }
})
// From the version after 0.2.0 on. Shared for reading and writing but not for removal, as a scanner may hold it:
// the file can be written to then, so only removing it tells whether it can be removed.
const removes = windows && after.localeCompare('0.2.0.0', 'en', { numeric: true }) > 0
if (removes) await check('the uninstaller keeps its entry when the program cannot be removed', async () => {
  const holder = spawnHidden('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `$file = [IO.File]::Open('${exe}', 'Open', 'Read', 'ReadWrite'); 'held'; Start-Sleep 120`],
  { env, stdio: ['ignore', 'pipe', 'ignore'] })
  try {
    await new Promise((resolve, reject) => {
      holder.stdout.once('data', resolve)
      holder.once('exit', () => reject(Error('The program could not be held open')))
    })
    assert.equal(run(join(installed, 'Uninstall Oyakata.exe'), ['/S']), 0, 'Uninstaller failed')
    await wait(1000)
    await until(() => !/Un_\w+\.exe/i.test(ask('tasklist.exe', ['/FO', 'CSV', '/NH'])), 'The uninstaller did not end', 90)
    const entry = ask('powershell.exe', ['-NoProfile', '-Command', "(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | Where-Object DisplayName -eq 'Oyakata').DisplayVersion"])
    assert(existsSync(exe), 'The program was removed while it was held')
    assert(entry, 'The program stays, and nothing is left to remove it with')
    assert(existsSync(join(installed, 'Uninstall Oyakata.exe')), 'The uninstaller is gone')
  } finally {
    holder.kill()
  }
})
if (removes) await check('uninstalled as from the list of installed apps, it says that it stopped, and goes on when asked to', async () => {
  const [ok, cancel, retry] = [1, 2, 4]
  /** Presses a button of the uninstaller's message box and gives what the box said; null when none with it came. */
  const press = (button, seconds) => {
    const pressed = spawnSyncHidden('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'press-dialog.ps1'), '-Button', String(button), '-Seconds', String(seconds)], { env, encoding: 'utf8', timeout: (seconds + 60) * 1000 })
    assert(pressed.status !== 2, `The box stayed after button ${button} was pressed: ${pressed.stdout.trim()}`)
    return pressed.status === 0 ? pressed.stdout.trim() : null
  }
  const uninstall = () => {
    assert.equal(run(join(installed, 'Uninstall Oyakata.exe'), []), 0, 'Uninstaller failed')
    assert(press(ok, 30), 'It did not ask whether to uninstall')
  }
  const over = () => until(() => !/Un_\w+\.exe/i.test(ask('tasklist.exe', ['/FO', 'CSV', '/NH'])), 'The uninstaller did not end', 60)
  const holder = spawnHidden('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `$file = [IO.File]::Open('${exe}', 'Open', 'Read', 'ReadWrite'); 'held'; Start-Sleep 300`],
  { env, stdio: ['ignore', 'pipe', 'ignore'] })
  try {
    await new Promise((resolve, reject) => {
      holder.stdout.once('data', resolve)
      holder.once('exit', () => reject(Error('The program could not be held open')))
    })
    uninstall()
    const said = press(cancel, 60)
    assert(said, 'It stopped and said nothing')
    console.log('It says:', said)
    await over()
    assert(existsSync(exe) && existsSync(join(installed, 'Uninstall Oyakata.exe')), 'Files were removed after Cancel')
    uninstall()
    // Tried again while it is still held, which takes 10 seconds, and let go meanwhile.
    assert(press(retry, 60), 'It stopped and said nothing the second time')
    await wait(1000)
    holder.kill()
    await over()
    assert(!existsSync(exe), 'The program is still there after Retry')
  } finally {
    holder.kill()
    // Close what it may still ask, so that it is not in the way of the next check.
    press(cancel, 2)
  }
  install('new', false)
})
if (windows) await check('the uninstaller waits for the program to be free, and removes it', async () => {
  // A program's file can still be in use for a moment when its turn comes. Here another program has it
  // open until the uninstaller has removed the updater's folder, which it does just before, and 2 seconds more.
  const updates = join(LOCALAPPDATA, 'oyakata-updater')
  // The check before this one had it removed.
  if (removes) mkdirSync(updates, { recursive: true })
  assert(existsSync(updates), 'No folder of the updater to go by')
  const holder = later && spawnHidden('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `$file = [IO.File]::Open('${exe}', 'Open', 'Read', '${removes ? 'ReadWrite' : 'Read'}'); 'held'; for ($i = 0; $i -lt 600 -and (Test-Path -LiteralPath '${updates}'); $i++) { Start-Sleep -Milliseconds 100 }; Start-Sleep 2; $file.Close()`],
  { env, stdio: ['ignore', 'pipe', 'ignore'] })
  if (holder) await new Promise((resolve, reject) => {
    holder.stdout.once('data', resolve)
    holder.once('exit', () => reject(Error('The program could not be held open')))
  })
  assert.equal(run(join(installed, 'Uninstall Oyakata.exe'), ['/S']), 0, 'Uninstaller failed')
  await until(() => !existsSync(exe), 'The program is still there')
})
assert.deepEqual(problems, [], `Lost in the upgrade from ${before} to ${after}`)
console.log(`Upgraded from ${before} to ${after}: all that was made is kept`)
process.exit(0)
