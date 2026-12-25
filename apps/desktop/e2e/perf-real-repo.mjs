// How long everyday actions take in a real, large repository: a clone given by its folder, left with
// three changes and then with two thousand. For each action it says how long it took, how long the
// app's two processes stood still, what the computer worked in processor seconds, the most memory
// the app held, and which git commands ran. The same commands are timed by themselves for
// comparison. It writes in the clone: give it one made for this.
//
//   pnpm build && node e2e/perf-real-repo.mjs <clone> [out.json]
//
// OYAKATA_PERF_APP_DIR names another build to drive (see perf-target.mjs), and OYAKATA_PERF_COMPARING=1
// leaves out what two builds do not differ in: git by itself, and the minutes left alone.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { command } from './commandKey.mjs'
import { perfTarget } from './perf-target.mjs'
import { tempFolder } from './testData.mjs'

const repo = resolve(process.argv[2])
const out = process.argv[3] && resolve(process.argv[3])
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const traces = join(userData, 'git-traces')
mkdirSync(traces)

const started = Date.now()
const note = (text) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s] ${text}`)
const git = (...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, encoding: 'utf8', windowsHide: true, maxBuffer: 512 * 1024 * 1024 })
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]

const files = git('ls-files', '-z').split('\0').filter(Boolean)
const comparing = process.env.OYAKATA_PERF_COMPARING === '1'
const main = git('symbolic-ref', '--short', 'HEAD').trim()
const text = files.filter((f) => /\.(ts|js|tsx|json|md)$/.test(f) && f.split('/').length > 2)
const spread = (count) => Array.from({ length: count }, (_, i) => text[Math.floor((i * text.length) / count)])
const older = 'measure/older'
git('branch', '-f', older, `${main}~500`)
note(`${files.length} files on ${main}; ${git('diff', '--name-only', older, main).split('\n').length - 1} differ on the other branch; ${cpus().length} processors, ${Math.round(totalmem() / 2 ** 30)} GB`)
// Installed packages, ignored by git, beside the tracked files.
const ignored = join(repo, 'node_modules')
for (let i = 0; i < 20_000; i++) {
  const folder = join(ignored, `dep${Math.floor(i / 100)}`)
  if (i % 100 === 0) mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `index${i}.js`), 'module.exports = 1\n')
}

// Git by itself, three times each: the first may have to read the disk.
const alone = []
const timed = (label, ...args) => {
  if (comparing) return
  const ms = []
  for (let i = 0; i < 3; i++) {
    const from = Date.now()
    try {
      git(...args)
    } catch (error) {
      if (error.status !== 1) throw error
    }
    ms.push(Date.now() - from)
  }
  alone.push({ label, first: ms[0], median: median(ms) })
  note(`git by itself, ${label}: first ${ms[0]} ms, middle ${median(ms)} ms`)
}
const CHANGED = spread(2600)
// Files the other branch does not differ in, so that git switches with the changes in place.
const same = (() => {
  const differ = new Set(git('diff', '--name-only', '-z', older, main).split('\0'))
  return CHANGED.filter((f) => !differ.has(f)).slice(0, 2000)
})()
const few = same.slice(0, 3)
const RARE = 'zq7needle'
for (const f of few) appendFileSync(join(repo, f), `\n${RARE}\nzq8other\n`)
// One in the top folder, whose mark the file list shows at once.
writeFileSync(join(repo, 'a-measure.txt'), 'one\n')
const folders = [...new Set(files.filter((f) => f.includes('/')).map((f) => f.split('/')[0]))]
const folder = ['src', 'packages', 'apps'].find((f) => folders.includes(f)) ?? folders[0]
timed('list the files', 'ls-files', '-co', '--exclude-standard', '-z')
timed('status, 3 changes', 'status', '--porcelain')
timed('diff, 3 changes', 'diff', '--numstat', '-z', '-M', 'HEAD', '--')
timed('search a rare word', 'grep', '-n', '-I', '--untracked', '-F', '-e', RARE)
timed('search a common word', 'grep', '-n', '-I', '--untracked', '-F', '-e', 'function')
for (const [label, ...args] of [['switch to the other branch', 'switch', '-q', older], ['switch back', 'switch', '-q', main], ['make a worktree', 'worktree', 'add', '-q', '-b', 'measure/alone', join(userData, 'alone')]]) {
  if (comparing) break
  const from = Date.now()
  git(...args)
  const ms = Date.now() - from
  alone.push({ label, first: ms, median: ms })
  note(`git by itself, ${label}: ${ms} ms`)
}

writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_big', vendor: 'shell', cwd: repo, title: 'Big', createdAt: 1, lastActiveAt: Date.now() }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_big', tabs: ['s_big'] } }],
  activeWorkbenchId: 'wb_main',
}))

const target = perfTarget(appDir, userData)
const env = { ...target.env, GIT_TRACE2_EVENT: traces, OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', DO_NOT_TRACK: '1' }
const launched = Date.now()
const app = await electron.launch({ executablePath: target.executablePath, args: target.args, env })
const page = await app.firstWindow()

/** What git the app ran since the last call: the words of each command and its time. */
const seen = new Set()
function gitRan() {
  const ran = []
  for (const name of readdirSync(traces)) {
    if (seen.has(name)) continue
    let words
    let ms
    for (const line of readFileSync(join(traces, name), 'utf8').split('\n')) {
      if (!line) continue
      let e
      try { e = JSON.parse(line) } catch { continue }
      if (e.event === 'start' && !e.sid.includes('/')) words = e.argv.slice(1).filter((w, i, all) => w !== '-c' && all[i - 1] !== '-c').join(' ').slice(0, 110)
      if (e.event === 'atexit' && !e.sid.includes('/')) ms = Math.round(e.t_abs * 1000)
    }
    // One still running is left for the next call.
    if (ms === undefined) continue
    seen.add(name)
    if (words) ran.push({ words, ms })
  }
  return ran.sort((a, b) => b.ms - a.ms)
}

const watch = () => {
  const g = globalThis
  g.__stall = 0
  let last = performance.now()
  clearInterval(g.__stallTimer)
  g.__stallTimer = setInterval(() => {
    const now = performance.now()
    g.__stall = Math.max(g.__stall, now - last - 20)
    last = now
  }, 20)
}
const busySeconds = () => cpus().reduce((n, c) => n + c.times.user + c.times.sys + (c.times.irq ?? 0), 0) / 1000
const appNow = () => app.evaluate(({ app }) => app.getAppMetrics().reduce((sum, m) => ({ mb: sum.mb + m.memory.workingSetSize / 1024, cpu: sum.cpu + (m.cpu.cumulativeCPUUsage ?? 0) }), { mb: 0, cpu: 0 }))

const rows = []
/** `settle` is how long what the action set going is still counted, after what is waited for has shown. */
async function step(label, run, settle = 1500) {
  await app.evaluate(watch)
  await page.evaluate(watch)
  gitRan()
  const cpuBefore = await appNow()
  const machineBefore = busySeconds()
  let peak = cpuBefore.mb
  let going = true
  const sampling = (async () => {
    while (going) {
      peak = Math.max(peak, (await appNow()).mb)
      await new Promise((done) => setTimeout(done, 400))
    }
  })()
  const from = Date.now()
  let said = ''
  let failed = false
  let ms
  try {
    said = (await run()) ?? ''
  } catch (error) {
    failed = true
    said = `FAILED: ${String(error.message).split('\n')[0]}`
  }
  ms = Date.now() - from
  await page.waitForTimeout(settle)
  going = false
  await sampling
  const after = await appNow()
  const row = {
    label, ms, failed, said,
    main: Math.round(await app.evaluate(() => globalThis.__stall)),
    page: Math.round(await page.evaluate(() => globalThis.__stall)),
    appCpu: +(after.cpu - cpuBefore.cpu).toFixed(1),
    machineCpu: +(busySeconds() - machineBefore).toFixed(1),
    peakMb: Math.round(peak),
    git: gitRan(),
  }
  rows.push(row)
  note(`${label}: ${ms} ms; stood still: main ${row.main}, page ${row.page} ms; processor: app ${row.appCpu} s, computer ${row.machineCpu} s; memory ${row.peakMb} MB${said ? `; ${said}` : ''}`)
  for (const g of row.git.slice(0, 8)) console.log(`          git ${g.ms} ms: ${g.words}`)
  if (row.git.length > 8) console.log(`          and ${row.git.length - 8} more`)
  return row
}
const until = async (fn, timeout = 180_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(25)) if (await fn()) return
  throw new Error(`not seen within ${timeout / 1000} s`)
}

const side = page.locator('.right-side')
const palette = page.locator('.quick-open')
const names = side.locator('.changes-name')
const tab = (name) => side.getByRole('tab', { name })
const toFront = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
const focusPane = () => page.locator('.pane .xterm').first().click({ position: { x: 40, y: 80 } })

async function quickOpen(label, name) {
  await focusPane()
  await step(`Open a file by name, the list${label}`, async () => {
    await page.keyboard.press(command('Control+P'))
    await until(async () => (await palette.locator('.palette-title').count()) >= 3)
  })
  await step(`Open a file by name, a name typed${label}`, async () => {
    await palette.locator('input').fill(name)
    await until(async () => (await palette.locator('.palette-title', { hasText: name }).count()) > 0, 60_000)
  })
  await page.keyboard.press('Escape')
}
async function search(label, word) {
  await focusPane()
  await page.keyboard.press(command('Control+Shift+F'))
  const dialog = page.getByRole('dialog', { name: 'Find text in project files' })
  const box = dialog.getByRole('textbox').first()
  // Each word is looked for once: one looked for before shows what was found, and Enter opens it.
  await box.fill('')
  await until(async () => (await dialog.getByRole('option').count()) === 0)
  await box.fill(word)
  await step(label, async () => {
    await box.press('Enter')
    await until(async () => (await dialog.getByRole('option').count()) > 0, 60_000)
    return `${await dialog.getByRole('option').count()} results drawn`
  })
  await page.keyboard.press('Escape')
}
async function switchTo(label, name) {
  const at = side.locator('.changes-branch button')
  await step(`${label}: the list of branches`, async () => {
    await at.click()
    await until(async () => (await page.getByRole('menu', { name: 'Switch branch' }).getByRole('menuitemradio').count()) > 0)
    return `${await page.getByRole('menu', { name: 'Switch branch' }).getByRole('menuitemradio').count()} branches`
  })
  const menu = page.getByRole('menu', { name: 'Switch branch' })
  await menu.getByRole('textbox').fill(name)
  await step(label, async () => {
    await menu.getByRole('menuitemradio', { name, exact: true }).click()
    await until(async () => (await at.textContent()).includes(name) && await at.isEnabled())
    const error = side.locator('.changes-publish-error')
    if (await error.count()) throw new Error((await error.innerText()).slice(0, 200))
  }, 5000)
}

const shots = out ? dirname(out) : userData
try {
  await step('Start, until the session shows', () => page.waitForSelector('.pane .xterm', { timeout: 120_000 }), 10_000)
  note(`from the launch to here ${Date.now() - launched} ms, 10 s of them waiting`)
  await focusPane()
  await step('Open the file list, with its marks', async () => {
    await page.locator('.topbar .side-toggle').click()
    await until(async () => (await side.locator('.file-row').count()) > 3)
    await until(async () => (await side.locator('.file-mark').count()) > 0, 60_000)
  })
  await step('Open a folder in the list', async () => {
    const before = await side.locator('.file-row').count()
    await side.locator(`.file-row[data-path="${folder}"]`).click()
    await until(async () => (await side.locator('.file-row').count()) > before)
  })
  await step('Open the changes, 3 files', async () => {
    await tab('Changes').click()
    await until(async () => (await side.locator('.changes-name', { hasText: 'a-measure.txt' }).count()) > 0)
    return `${await names.count()} files drawn`
  })
  const written = (label, file) => step(label, async () => {
    writeFileSync(join(repo, file), 'one\n')
    await until(async () => (await side.locator('.changes-name', { hasText: file }).count()) > 0, 60_000)
  })
  // The app leaves a folder alone for a while after each reading (see changesPace): once with that
  // over, once right after.
  await page.waitForTimeout(12_000)
  await written('A file written shows in the changes, 3 files', 'a-measure-2.txt')
  await written('Another right after, 3 files', 'a-measure-3.txt')
  await step('Open the diff of a file, 3 changed', async () => {
    await side.locator('.changes-file-row').first().click()
    await until(async () => (await side.locator('.changes-file.open .diff-box').count()) > 0)
  })
  await page.screenshot({ path: join(shots, 'three.png') })
  const last = files.at(-1).split('/').at(-1)
  await quickOpen('', last)
  await quickOpen(', again', last)
  await search('Search every file, a rare word', RARE)
  await search('Search every file, another rare word', 'zq8other')
  await search('Search every file, a common word', 'function')
  await switchTo('Switch to the other branch', older)
  await switchTo('Switch back', main)
  await step('Make a worktree', async () => {
    const made = await page.evaluate((folder) => window.oyakata.createWorktree(folder, { name: 'measure-tree' }), repo)
    if (!made.ok) throw new Error(made.error)
  }, 5000)
  if (!comparing) await step('Left alone for a minute, the changes open', () => page.waitForTimeout(60_000), 0)

  for (const f of same) appendFileSync(join(repo, f), '\nmeasured\n')
  note(`${git('status', '--porcelain').split('\n').length - 1} changes`)
  timed('status, 2,000 changes', 'status', '--porcelain')
  timed('diff, 2,000 changes', 'diff', '--numstat', '-z', '-M', 'HEAD', '--')
  await step('Read the changes again, 3 files to 2,000', async () => {
    await toFront()
    await until(async () => (await names.count()) > 20 || /\b(1|2),?\d{3}\b/.test(await side.innerText()))
    return `${await names.count()} files drawn`
  })
  await tab('Files').click()
  await page.waitForTimeout(2000)
  await step('Open the changes, 2,000 files', async () => {
    await tab('Changes').click()
    await until(async () => (await names.count()) > 20)
    return `${await names.count()} files drawn`
  })
  await page.waitForTimeout(12_000)
  await written('A file written shows in the changes, 2,000 files', 'a-measure-4.txt')
  await written('Another right after, 2,000 files', 'a-measure-5.txt')
  await step('Open the diff of a file, 2,000 changed', async () => {
    await side.locator('.changes-file:not(.open) .changes-file-row').first().click()
    await until(async () => (await side.locator('.changes-file.open .diff-box').count()) > 0)
  })
  await page.screenshot({ path: join(shots, 'two-thousand.png') })
  await quickOpen(', 2,000 changed', last)
  await switchTo('Switch with 2,000 changed', older)
  if (!comparing) await step('Left alone for a minute, 2,000 changed', () => page.waitForTimeout(60_000), 0)

} catch (error) {
  note(`STOPPED: ${String(error.message).split('\n')[0]}`)
  process.exitCode = 1
  await page.screenshot({ path: join(shots, 'stopped.png') }).catch(() => {})
} finally {
  console.log('\n| Action | ms | main still | page still | app s | computer s | MB |\n| --- | ---: | ---: | ---: | ---: | ---: | ---: |')
  for (const r of rows) console.log(`| ${r.label} | ${r.failed ? 'FAILED' : r.ms} | ${r.main} | ${r.page} | ${r.appCpu} | ${r.machineCpu} | ${r.peakMb} |`)
  console.log('\n| Git by itself | first ms | middle ms |\n| --- | ---: | ---: |')
  for (const r of alone) console.log(`| ${r.label} | ${r.first} | ${r.median} |`)
  const log = join(userData, 'logs', 'main.log')
  const told = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => /held up|busy|not responding|unresponsive|warn|error/i.test(l)) : []
  console.log(`\nthe app's log, warnings (${told.length}):\n${told.slice(0, 30).join('\n')}`)
  if (out) writeFileSync(out, JSON.stringify({ files: files.length, rows, alone }, null, 1))
  await app.close().catch(() => {})
  note('closed')
}
