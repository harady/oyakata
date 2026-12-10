// How the app does with a very large repository: 100,000 tracked files, 20,000 ignored ones and a
// thousand changes. Opens the file list, the changes and a diff, finds a file and some text, makes a
// worktree, and says for each how long it took and how long the app's two processes stood still.
// Not one of the checks run with `pnpm e2e`: making the repository takes minutes.
//
//   pnpm build && node e2e/perf-big-repo.mjs [files]

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { command } from './commandKey.mjs'
import { tempFolder } from './testData.mjs'

const FILES = Number(process.argv[2]) || 100_000
const FLAT = Math.min(8000, Math.floor(FILES / 10))
const IGNORED = Math.floor(FILES / 5)

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const repo = join(userData, 'big')
mkdirSync(repo)

const started = Date.now()
const note = (text) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s] ${text}`)
const git = (args, input) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, input, encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024 })

// The first commit goes in through fast-import, then is checked out with several workers.
git(['init', '-q', '-b', 'main'])
for (const [key, value] of [['core.autocrlf', 'false'], ['core.longpaths', 'true'], ['gc.auto', '0'], ['checkout.workers', '8']]) git(['config', key, value])
const name = (i) => (i < FLAT ? `flat/file${i}.ts` : `packages/pkg${String(Math.floor(i / 500)).padStart(3, '0')}/src/part${Math.floor(i / 50) % 10}/file${i}.ts`)
const body = (i) => `export const value${i} = ${i}\n`
const long = Array.from({ length: 20_000 }, (_, i) => `line ${i} of a long file`).join('\n') + '\n'
const stream = []
const entry = (path, text) => stream.push(`M 100644 inline ${path}\ndata ${Buffer.byteLength(text)}\n${text}\n`)
stream.push('commit refs/heads/main\ncommitter Test <test@example.com> 1700000000 +0000\ndata 5\nfirst\n')
entry('.gitignore', 'node_modules/\n.claude/\n')
entry('long.txt', long)
for (let i = 0; i < FILES; i++) entry(name(i), body(i))
git(['fast-import', '--quiet'], stream.join(''))
note(`committed ${FILES} files`)
git(['checkout', '-q', '-f', 'main'])
note('checked out')
for (let i = 0; i < IGNORED; i++) {
  const folder = join(repo, 'node_modules', `dep${Math.floor(i / 100)}`)
  if (i % 100 === 0) mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `index${i}.js`), 'module.exports = 1\n')
}
note(`wrote ${IGNORED} ignored files`)
// 800 changed, 200 new, and every line of the long file changed.
for (let i = 0; i < 800; i++) appendFileSync(join(repo, name(FLAT + i * Math.floor((FILES - FLAT) / 800))), `export const more${i} = true\n`)
mkdirSync(join(repo, 'added'))
for (let i = 0; i < 200; i++) writeFileSync(join(repo, 'added', `new${i}.ts`), `export const added${i} = 'needle'\n`)
writeFileSync(join(repo, 'long.txt'), long.replaceAll('long file', 'changed file'))
note('made the changes')
const timed = (label, args) => {
  const from = Date.now()
  git(args)
  note(`git by itself, ${label}: ${Date.now() - from} ms`)
}
timed('status', ['status', '--porcelain'])
timed('status again', ['status', '--porcelain'])
// The commands the changes list runs side by side (see branchChanges), one at a time.
timed('changes: tracked diff', ['diff', '--raw', '--numstat', '-z', '-M', '--no-color', '--no-ext-diff', '--no-textconv', 'HEAD', '--'])
timed('changes: tracked diff, no renames', ['diff', '--raw', '--numstat', '-z', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', 'HEAD', '--'])
timed('changes: new files', ['ls-files', '--others', '--exclude-standard', '-z'])
timed('changes: new files again', ['ls-files', '--others', '--exclude-standard', '-z'])
timed('changes: committed range', ['merge-base', 'main', 'HEAD'])

writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_big', vendor: 'shell', cwd: repo, title: 'Big', createdAt: 1, lastActiveAt: Date.now() }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_big', tabs: ['s_big'] } }],
  activeWorkbenchId: 'wb_main',
}))

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '' } })
const page = await app.firstWindow()

// Each process notes the longest it could not run a 20 ms timer.
const watch = () => {
  const g = globalThis
  g.__stall = 0
  let last = performance.now()
  g.__stallTimer ??= setInterval(() => {
    const now = performance.now()
    g.__stall = Math.max(g.__stall, now - last - 20)
    last = now
  }, 20)
}
const stalls = async () => ({
  main: Math.round(await app.evaluate(() => globalThis.__stall)),
  page: Math.round(await page.evaluate(() => globalThis.__stall)),
})
const rows = []
async function step(label, run) {
  await app.evaluate(watch)
  await page.evaluate(watch)
  const from = Date.now()
  let said = ''
  let failed = false
  try {
    said = (await run()) ?? ''
  } catch (error) {
    failed = true
    said = `FAILED: ${String(error.message).split('\n')[0]}`
  }
  const ms = Date.now() - from
  // What the step set going may still hold a process up.
  await page.waitForTimeout(1000)
  const stall = await stalls()
  rows.push({ label, ms, ...stall, failed })
  note(`${label}: ${ms} ms; stood still: main ${stall.main} ms, page ${stall.page} ms${said ? `; ${said}` : ''}`)
}
const until = async (fn, timeout = 120_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(100)) if (await fn()) return
  throw new Error(`not seen within ${timeout / 1000} s`)
}

const side = page.locator('.right-side')
const row = (path) => side.locator(`.file-row[data-path="${path}"]`)
try {
  await step('start with a session in the repository', async () => {
    await page.waitForSelector('.pane .xterm', { timeout: 120_000 })
    await page.waitForTimeout(8000)
  })
  await step('open the file list, with its marks', async () => {
    await page.locator('.pane').first().click({ position: { x: 40, y: 80 } })
    await page.locator('.topbar .side-toggle').click()
    await until(async () => (await row('flat').count()) === 1)
    await until(async () => (await row('long.txt').locator('.file-mark').count()) === 1, 30_000)
  })
  await step(`open a folder of ${FLAT} files`, async () => {
    await row('flat').click()
    await until(async () => (await side.locator('.file-row').count()) > 1000)
    return `${await side.locator('.file-row').count()} rows drawn`
  })
  await step('close that folder', async () => {
    await row('flat').click()
    await until(async () => (await side.locator('.file-row').count()) < 100)
  })
  await step('open the changes', async () => {
    await side.getByRole('tab', { name: 'Changes' }).click()
    await until(async () => (await side.locator('.changes-name').count()) > 0)
    return `${await side.locator('.changes-name').count()} files drawn`
  })
  // The app's own read of the list, apart from drawing it: asked straight through the bridge.
  for (const label of ['first', 'second']) {
    await step(`changes list read by the app (${label} time, no drawing)`, async () => {
      const read = await page.evaluate((folder) => window.oyakata.branchChanges(folder), repo)
      return `${read.uncommitted.length} files`
    })
  }
  await step('open the diff of one file', async () => {
    await side.locator('.changes-file-row').first().click()
    await until(async () => (await side.locator('.changes-file.open .diff-box').count()) > 0)
  })
  await step('open the diff of a 20,000-line change', async () => {
    const long = side.locator('.changes-file-row', { hasText: 'long.txt' })
    await long.click()
    await until(async () => (await long.locator('xpath=ancestor::li[1]').locator('.diff-box, .changes-note').count()) > 0)
    return `${await side.locator('.diff-line').count()} diff lines drawn`
  })
  await step('write a file while the changes are open', async () => {
    writeFileSync(join(repo, 'added', 'later.ts'), 'export const later = 1\n')
    // The changes are read again when the window comes back to the front.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await until(async () => (await side.locator('.changes-name', { hasText: 'later.ts' }).count()) > 0, 60_000)
  })
  await step('close the side panel', async () => {
    await page.locator('.topbar .side-toggle').click()
  })
  const palette = page.locator('.quick-open')
  await step('Ctrl+P: list the files', async () => {
    await page.locator('.pane .xterm').click()
    await page.keyboard.press(command('Control+P'))
    await until(async () => (await palette.locator('.palette-title').count()) >= 3)
  })
  await step('Ctrl+P: type a name', async () => {
    await page.keyboard.type('file1234', { delay: 60 })
    await until(async () => (await palette.locator('.palette-title', { hasText: 'file1234' }).count()) > 0, 30_000)
  })
  await step('Ctrl+P: a file late in the repository', async () => {
    const last = `file${FILES - 1}.ts`
    await palette.locator('input').fill(last)
    await page.waitForTimeout(500)
    return (await palette.locator('.palette-title', { hasText: last }).count()) > 0 ? 'found' : 'NOT FOUND'
  })
  await page.keyboard.press('Escape')
  await step('Ctrl+Shift+F: find text', async () => {
    await page.keyboard.press(command('Control+Shift+F'))
    const dialog = page.getByRole('dialog', { name: 'Find text in project files' })
    await dialog.getByRole('textbox').fill('needle')
    await dialog.getByRole('textbox').press('Enter')
    await until(async () => (await dialog.getByRole('option').count()) > 0 || /No (matches|results)|limit|not shown/i.test(await dialog.innerText()), 60_000)
    return `${await dialog.getByRole('option').count()} results`
  })
  await page.keyboard.press('Escape')
  await step('make a worktree', async () => {
    const made = await page.evaluate((folder) => window.oyakata.createWorktree(folder, { name: 'big-tree' }), repo)
    return made.ok ? 'made' : `FAILED: ${made.error}`
  })
  // The same folder as one without git: the lists are then made by reading the folders.
  const hidden = join(userData, 'git-put-aside')
  if (existsSync(join(repo, '.git', 'worktrees'))) note(`worktree folder there: ${existsSync(join(repo, '.claude', 'worktrees', 'big-tree'))}`)
  renameSync(join(repo, '.git'), hidden)
  await step('without git, Ctrl+P: list the files', async () => {
    await page.locator('.pane .xterm').click()
    await page.keyboard.press(command('Control+P'))
    await until(async () => (await palette.locator('.palette-title').count()) >= 3)
  })
  await page.keyboard.press('Escape')

  console.log('\nstep | ms | main stood still (ms) | page stood still (ms)')
  for (const r of rows) console.log(`${r.label} | ${r.failed ? 'FAILED' : r.ms} | ${r.main} | ${r.page}`)
  const log = join(userData, 'logs', 'main.log')
  const told = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => /held up|busy|not responding|unresponsive|warn|error/i.test(l)) : []
  console.log(`\nthe app's log, warnings (${told.length}):\n${told.slice(0, 30).join('\n')}`)
} finally {
  await app.close().catch(() => {})
  note('closed')
}
