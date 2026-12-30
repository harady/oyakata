// Run only on a fresh GitHub-hosted Windows runner (.github/workflows/windows-installed.yml, with `keeps`).
// For the jumps people make at a release: an older published version is installed and filled with made-up
// work, a newer one is installed over it, the older one is put back, and the newer one installed again.
// Every file in the data folder is compared at each step and each difference listed, and what was made is
// looked for on screen. Then the older version is updated by the button in the top bar while a reply is
// under way. The app uses its everyday folders here. CHECK_ROOT holds old.exe, new.exe and feed/, the
// files the newer release offers an updater (latest.yml and its installer).
import assert from 'node:assert/strict'
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { basename, join, relative } from 'node:path'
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
// The everyday folder: the app the installer starts again has none of this environment, and must find the same records.
env.CODEX_HOME = join(process.env.USERPROFILE, '.codex')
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
    for (const line of log.split('\n')) if (/Oyakata |Error|EPERM|ENOENT|EBUSY/.test(line)) console.log('App said:', line.slice(0, 400))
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
const out = join(root, 'out')
mkdirSync(out, { recursive: true })

// Every file of the data folder but what Chromium keeps for itself.
const skipped = /^(Cache|Code Cache|GPUCache|Dawn.*Cache|GrShaderCache|GraphiteDawnCache|ShaderCache|blob_storage|Local Storage|Session Storage|Network|Shared Dictionary|Crashpad|logs|cli|agent-guide|host|programs|far-node|shared_proto_db|WebStorage|IndexedDB|Service Worker|Partitions|DIPS.*|SharedStorage.*|Trust Tokens.*|Local State|Preferences|lockfile)$/i
function snapshot(label) {
  const files = {}
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (skipped.test(entry.name)) continue
      const path = join(dir, entry.name)
      if (entry.isDirectory()) { walk(path); continue }
      const name = relative(data, path).replaceAll('\\', '/')
      let bytes
      try { bytes = readFileSync(path) } catch (error) { files[name] = `unreadable: ${error.code}`; continue }
      if (name.endsWith('.json')) { try { files[name] = JSON.parse(bytes.toString('utf8')); continue } catch { /* kept by its hash */ } }
      files[name] = `sha256:${createHash('sha256').update(bytes).digest('hex').slice(0, 16)} (${bytes.length} bytes)`
    }
  }
  walk(data)
  writeFileSync(join(out, `${label}.json`), JSON.stringify(files, null, 1))
  return files
}
function flatten(value, at, into) {
  if (value === null || typeof value !== 'object') return into.set(at, value)
  const entries = Array.isArray(value)
    ? value.map((item, i) => [typeof item === 'string' ? `=${item}` : item?.id ?? item?.n ?? item?.name ?? i, item])
    : Object.entries(value)
  if (!entries.length) into.set(at, Array.isArray(value) ? '[]' : '{}')
  for (const [key, item] of entries) flatten(item, `${at} > ${key}`, into)
  return into
}
function compare(label, a, b) {
  const older = new Map(), newer = new Map()
  for (const [file, value] of Object.entries(a)) flatten(value, file, older)
  for (const [file, value] of Object.entries(b)) flatten(value, file, newer)
  const lost = [], changed = [], added = []
  for (const [at, value] of older) {
    if (!newer.has(at)) lost.push(`${at} = ${JSON.stringify(value)?.slice(0, 120)}`)
    else if (newer.get(at) !== value) changed.push(`${at}: ${JSON.stringify(value)?.slice(0, 80)} -> ${JSON.stringify(newer.get(at))?.slice(0, 80)}`)
  }
  for (const at of newer.keys()) if (!older.has(at)) added.push(at)
  const report = [`=== ${label}: ${lost.length} gone, ${changed.length} changed, ${added.length} added`,
    ...lost.map((line) => `GONE ${line}`), ...changed.map((line) => `CHANGED ${line}`), ...added.map((line) => `ADDED ${line}`)].join('\n')
  console.log(report)
  writeFileSync(join(out, `diff ${label}.txt`), report)
}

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
const put = (name, value) => writeFileSync(join(data, name), JSON.stringify(value))

install('old', false)
const before = version()
mkdirSync(data, { recursive: true })
const second = join(root, 'account-second')
const third = join(root, 'account-third')
for (const folder of [second, third]) mkdirSync(folder, { recursive: true })
const at = Date.now()
const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
put('state.json', {
  version: 2, chosenPermissions: true,
  settings: {
    commands: { codex: `${shell} -NoProfile -NonInteractive -File "${chat}"` }, trustedFolders: [work], updateChannel: 'latest', terminalFontSize: 17, theme: 'dark',
    accounts: { codex: [{ name: 'Second', folder: second }], claude: [{ name: 'Work', folder: third }] },
    lastAccounts: { claude: third }, browserLinksInApp: true,
  },
  sessions: [
    { id: 's_shell', vendor: 'shell', title: 'Kept shell', cwd: work, createdAt: 1 },
    { id: 's_split', vendor: 'shell', title: 'Split shell', cwd: work, createdAt: 2 },
    { id: 's_away', vendor: 'shell', title: 'Put away', cwd: work, createdAt: 3, archived: true, archivedAt: at },
  ],
  workbenches: [
    { id: 'wb_main', name: 'Main', layout: pane('p_1', null) },
    { id: 'wb_second', name: 'Second bench', layout: pane('p_2', 's_shell'), color: 'blue', group: 'Group A' },
    { id: 'wb_split', name: 'Split bench', layout: { kind: 'split', id: 'sp_1', dir: 'row', ratio: 0.4, a: pane('p_3', 's_split'), b: pane('p_4', null) } },
  ],
  archivedWorkbenches: [{ id: 'wb_away', name: 'Put away whole', layout: pane('p_9', 's_away'), archivedAt: at }],
  activeWorkbenchId: 'wb_main',
})

let token = ''
let botId = ''
const noProblems = async (page) => assert.deepEqual(await page.evaluate(() => window.oyakata.savedFileProblems?.() ?? []), [])
await visit(async (page) => {
  await page.locator('.sidebar').getByRole('button', { name: /New session$/ }).first().click()
  const form = page.locator('.new-page')
  await form.getByRole('radio', { name: /^Codex/ }).click()
  await form.locator('.pick-item[title]', { hasText: 'sample' }).click()
  await form.locator('textarea').fill('Say hello')
  await form.getByRole('button', { name: /Start chat/ }).click()
  await page.getByText(answer, { exact: true }).first().waitFor({ timeout: 120_000 })
  await page.locator('.chat .composer-box textarea').fill(draft)
  const made = await page.evaluate((cwd) => window.oyakata.createBot({ name: 'Keeper', role: 'Keep the notes.', projects: [cwd], vendor: 'codex' }), work)
  assert(made.ok, `The bot was not made: ${made.error}`)
  for (const task of [
    { id: 'sched-daily', name: 'Daily task', schedule: { kind: 'daily', hour: 3, minute: 0 }, vendor: 'shell', prompt: 'echo daily' },
    { id: 'sched-kept', name: 'Kept task', schedule: { kind: 'manual' }, vendor: 'shell', prompt: 'echo kept' },
  ]) console.log('Task saved:', JSON.stringify(await page.evaluate(([t, cwd]) => window.oyakata.saveScheduledTask({ ...t, enabled: true, cwd, createdAt: Date.now() }), [task, work])))
  console.log('Task run:', JSON.stringify(await page.evaluate(() => window.oyakata.runScheduledTaskNow('sched-kept'))))
  console.log('Item added:', JSON.stringify(await page.evaluate(() => window.oyakata.addItem('Ship the notes', 'The notes are out', null))).slice(0, 200))
  console.log('Item added:', JSON.stringify(await page.evaluate(() => window.oyakata.addItem('Then tell people', '', 1))).slice(0, 200))
  const status = await page.evaluate(() => window.oyakata.mobileOpen(true))
  assert(status.open, `The phone page did not open: ${status.error}`)
  const { code } = await page.evaluate(() => window.oyakata.mobilePair())
  const paired = await phone('/api/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Kept phone' }) })
  assert.equal(paired.status, 200, 'The phone was not paired')
  token = (await paired.json()).token
  const push = await phone('/api/push', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/sample', keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } } }) })
  console.log('Push subscription:', push.status, (await push.text()).slice(0, 200))
  await wait(8000)
})

console.log('Data folder:', readdirSync(data).join(', '))
if (existsSync(join(data, 'logs'))) for (const name of readdirSync(join(data, 'logs'))) for (const line of readFileSync(join(data, 'logs', name), 'utf8').split('\n')) if (/could not|error|warn|items/i.test(line)) console.log('App said:', line.slice(0, 500))

// What needs the identifiers the older version made, or a session of an agent to write it.
{
  const state = read('state.json')
  const chatId = state.sessions.find((s) => s.vendor === 'codex' && s.title !== 'Keeper')?.id
  botId = read('bots.json').bots?.[0]?.id ?? read('bots.json')[0]?.id
  assert(chatId && botId, 'No chat or bot to seed')
  const items = read('items.json')
  items.items.push({ n: items.lastN + 1, title: 'Which color', state: 'needs-you', owner: { session: chatId }, links: { sessions: [chatId], urls: ['https://example.com/a'] }, log: [{ at, by: chatId, what: 'Asked' }], createdAt: at, updatedAt: at, fromPerson: true,
    ask: { question: 'Which color?', choices: ['Red', 'Blue'], recommended: 1, detail: 'For the header', by: chatId, at } })
  items.items.push({ n: items.lastN + 2, title: 'Finished one', state: 'done', owner: 'person', result: 'Out', doneUnseen: true, links: { sessions: [], urls: [] }, log: [], createdAt: at, updatedAt: at, closedAt: at })
  items.lastN += 2
  put('items.json', items)
  put('queued-messages.json', { [`codex:${chatId}`]: { messages: [{ text: 'Waiting in line', vendor: 'codex' }] }, s_shell: { messages: [{ text: 'Also waiting', vendor: 'claude' }] } })
  put('bot-wakes.json', { version: 1, bots: { [botId]: { inbox: [{ at, kind: 'mail', from: chatId, fromTitle: 'Sample', text: 'Kept for the bot' }], wakes: [at - 3_600_000], failures: 0, extra: { day: '2030-01-01', wakes: 2 }, lookedAt: at } }, told: ['told-one'], given: [] })
  put('stopped-sessions.json', ['s_shell'])
  put('working-sessions.json', ['s_split'])
  const tasks = read('scheduled-tasks.json')
  tasks.tasks.push({ id: 'sched-chat', name: 'In a chat', enabled: false, schedule: { kind: 'weekly', days: [1], hour: 9, minute: 0 }, vendor: 'codex', prompt: 'Say hello', createdAt: at, chat: { sessionId: chatId, until: at + 30 * 86_400_000, folder: work } })
  tasks.runs = { ...tasks.runs, 'sched-daily': [{ taskId: 'sched-daily', dueAt: at - 86_400_000, at: at - 86_400_000, status: 'skipped-apart' }] }
  put('scheduled-tasks.json', tasks)
  const stored = read('bots.json')
  const home = (stored.bots ?? stored)[0].folder
  if (existsSync(home)) writeFileSync(join(home, 'MEMORY.md'), '# Memory\n\n- The notes go out on Fridays.\n')
  else throw Error(`No bot folder at ${home}`)
}
snapshot('0-seeded')

/** What a person sees: the chat and its draft, the benches, the bot, the schedules and the items. */
async function seen(page, label) {
  await check(`${label}: no saved file unreadable`, () => noProblems(page))
  await check(`${label}: benches and archive in the sidebar`, async () => {
    for (const name of ['Main', 'Second bench', 'Split bench']) await page.locator('.sidebar').getByText(name, { exact: true }).first().waitFor()
    await page.getByRole('region', { name: 'Archived' }).first().waitFor()
  })
  await check(`${label}: chat answer and draft`, async () => {
    await page.locator('.sidebar').getByText('Main', { exact: true }).first().click()
    await page.getByText(answer, { exact: true }).first().waitFor({ timeout: 60_000 })
    await until(async () => (await page.locator('.chat .composer-box textarea').first().inputValue()) === draft, 'The draft is not there', 30)
  })
  await check(`${label}: bot, tasks and items`, async () => {
    const got = await page.evaluate(async () => ({ bots: JSON.stringify(await window.oyakata.bots()), tasks: JSON.stringify(await window.oyakata.scheduledTasks()), items: JSON.stringify(await window.oyakata.items()) }))
    console.log(label, 'items', got.items.slice(0, 900))
    assert(got.bots.includes('Keeper'), 'no bot')
    for (const name of ['Daily task', 'Kept task', 'In a chat']) assert(got.tasks.includes(name), `no task ${name}`)
    for (const name of ['Ship the notes', 'Then tell people', 'Which color', 'Finished one']) assert(got.items.includes(name), `no item ${name}`)
  })
  await check(`${label}: the bot is on screen`, () => page.getByText('Keeper').first().waitFor())
  await check(`${label}: the phone is still paired`, async () => {
    const status = await page.evaluate(() => window.oyakata.mobileOpen(true))
    assert(status.open, status.error)
    assert.equal((await phone('/api/sessions', { headers: { authorization: `Bearer ${token}` } })).status, 200)
  })
  console.log(label, 'sidebar:', JSON.stringify((await page.locator('.sidebar').innerText()).slice(0, 900)))
}
async function step(name, label, more) {
  await visit(async (page) => {
    await seen(page, label)
    await more?.(page)
    await wait(8000)
  })
  return snapshot(name)
}

const a = await step('1-old', `${before} (seeded)`)
install('new', true)
const after = version()
assert.notEqual(after, before, 'The version did not change')
const b = await step('2-new', `${after} (updated)`)
const c = await step('3-new-used', `${after} (used)`, async (page) => {
  console.log('Item added in the newer one:', JSON.stringify(await page.evaluate(() => window.oyakata.addItem('Added later', '', null))).slice(0, 120))
  await page.evaluate((cwd) => window.oyakata.saveScheduledTask({ id: 'sched-new', name: 'Made in the newer one', enabled: true, schedule: { kind: 'manual' }, vendor: 'shell', cwd, prompt: 'echo new', createdAt: Date.now() }), work)
})
install('old', true)
await check('the older version can be put back', () => assert.equal(version(), before))
const d = await step('4-old-again', `${before} (put back)`, async (page) => {
  await page.evaluate((cwd) => window.oyakata.saveScheduledTask({ id: 'sched-back', name: 'Made when back', enabled: true, schedule: { kind: 'manual' }, vendor: 'shell', cwd, prompt: 'echo back', createdAt: Date.now() }), work)
})
install('new', true)
const e = await step('5-new-again', `${after} (updated again)`)

// Updated as a person with the app open does it: Restart in the top bar, with a reply under way.
install('old', true)
const feed = join(root, 'feed')
const server = createServer((request, response) => {
  const name = basename(new URL(request.url, 'http://127.0.0.1').pathname)
  const file = join(feed, name)
  if (!/^(latest\.yml|Oyakata-Setup-[\w.-]+)$/.test(name) || !existsSync(file)) return response.writeHead(404).end()
  response.writeHead(200, { 'content-length': statSync(file).size })
  createReadStream(file).pipe(response)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
env.OYAKATA_UPDATE_URL = `http://127.0.0.1:${server.address().port}/`
// A hidden run downloads an update but never installs it. This machine is made for the run.
delete env.OYAKATA_HIDDEN
/** The IDs of the processes that `where` picks, not counting what Chromium starts for itself. */
const running = (where) => ask('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { ${where} -and $_.CommandLine -notlike '*--type=*' -and $_.ProcessId -ne $PID } | ForEach-Object ProcessId`]).split(/\s+/).filter(Boolean).sort().join(' ')
const appIds = () => running("$_.Name -eq 'Oyakata.exe'")
/** The session host and the stand-ins it runs: what must go on while the app is replaced. */
const kept = () => `host ${running("$_.Name -eq 'oyakata-host.exe'")}; agents ${running("$_.CommandLine -like '*windows-chat.ps1*app-server*'")}`
/** Whether the stand-in wrote the slow reply to its end. */
const replied = () => readdirSync(join(env.CODEX_HOME, 'sessions'), { recursive: true })
  .some((name) => name.endsWith('.jsonl') && readFileSync(join(env.CODEX_HOME, 'sessions', name), 'utf8').includes('The first half. The second half.'))
const late = 'Draft written while a reply was coming'
await check('a reply under way goes on through Restart to update', async () => {
  await visit(async (page) => {
    await page.locator('.sidebar').getByText('Main', { exact: true }).first().click()
    await until(async () => (await page.evaluate(() => window.oyakata.updateStatus())).kind === 'ready', 'No update became ready', 240)
    assert(await page.evaluate(() => window.oyakata.updateKeepsSessions()), 'This update ends the sessions')
    const box = page.locator('.chat .composer-box textarea').first()
    await box.fill('Say hello slowly')
    await box.press('Enter')
    await page.getByText('The first half.').first().waitFor({ timeout: 60_000 })
    await box.fill(late)
    await wait(3000)
    const was = appIds()
    const before = kept()
    assert(!replied(), 'The reply was over before the update')
    await page.getByRole('button', { name: /^Update .* ready · Restart$/ }).click()
    await until(() => version() === after && appIds() && appIds() !== was, 'The newer version did not start by itself', 180)
    // Started by the installer, with no port to reach it by: looked at from outside while the reply ends.
    await wait(15_000)
    assert(!replied(), 'The reply ended before the newer version had settled')
    assert.equal(kept(), before, 'The session host or the agent did not go on')
    await until(replied, 'The reply did not end', 240)
    await wait(10_000)
    // At rest, the newer version may start the agent afresh; the host stays.
    assert.equal(kept().split(';')[0], before.split(';')[0], 'The session host did not go on')
    // Ended here, and started again to look. An app ended from outside takes its sessions with it.
    for (const id of appIds().split(' ')) run('taskkill.exe', ['/PID', id, '/F'])
    await wait(5000)
  })
})
env.OYAKATA_HIDDEN = '1'
delete env.OYAKATA_UPDATE_URL
server.close()
await visit(async (page) => {
  await check('after that, the reply is whole and the draft is there', async () => {
    await page.locator('.sidebar').getByText('Main', { exact: true }).first().click()
    await page.getByText('The first half. The second half.').first().waitFor({ timeout: 60_000 })
    await until(async () => (await page.locator('.chat .composer-box textarea').first().inputValue()) === late, 'The draft is not there', 30)
  })
  await check('and the conversation goes on', async () => {
    const box = page.locator('.chat .composer-box textarea').first()
    const earlier = await page.getByText(answer, { exact: true }).count()
    await box.fill('Say hello')
    await box.press('Enter')
    await until(async () => (await page.getByText(answer, { exact: true }).count()) > earlier, 'No further answer', 120)
  })
  await wait(3000)
})
await check('the app the installer started collected no usage counts', async () => assert(!existsSync(join(data, 'telemetry-counts.json'))))

compare(`1 ${before} to ${after}`, a, b)
compare(`2 ${after} used, then ${before} put back`, c, d)
compare(`3 ${before} put back, then ${after} again`, d, e)
compare(`4 whole way, ${after} used to ${after} again`, c, e)
console.log(problems.length ? `Not seen: ${problems.join('; ')}` : 'All seen on screen at every step')
process.exit(problems.length ? 1 : 0)
