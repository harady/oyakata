// End-to-end check of "Stage all", "Unstage all" and "Discard all…" in the Changes tab: they are there
// for one of the two sides of the index, act on what is listed, and say what was left and why.
//
//   pnpm build && pnpm e2e

import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { captureWindow } from './captureWindow.mjs'
import { command } from './commandKey.mjs'
import { questionsOf } from './dialogs.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
const data = tempFolder('changes-all-')
const repo = join(data, 'project')
mkdirSync(join(repo, 'held'), { recursive: true })
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: repo, encoding: 'utf8', windowsHide: true, stdio: 'pipe' })
const put = (name, text) => writeFileSync(join(repo, name), text)
const text = (name) => (existsSync(join(repo, name)) ? readFileSync(join(repo, name), 'utf8') : null)
git('init', '-q', '-b', 'main')
git('config', 'core.autocrlf', 'false')
for (const name of ['one.txt', 'two.txt', 'held/three.txt', 'clash.txt']) put(name, 'start\n')
git('add', '.')
git('commit', '-q', '-m', 'first')
put('one.txt', 'edited\n')
put('two.txt', 'edited\n')
put('new.txt', 'new\n')
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, activeWorkbenchId: 'wb',
  sessions: [{ id: 's', vendor: 'shell', cwd: repo, title: 'Project', createdAt: 1, lastActiveAt: Date.now() }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's' } }],
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ` (${detail})`}`)
}
const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
let letGo = () => {}
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(30_000)
  const until = async (fn, timeout = 30_000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(100)) if (await fn()) return true
    return false
  }
  const questions = questionsOf(page)
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane-head').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(command('Control+Shift+D'))
  const side = page.locator('.right-side')
  const names = async () => (await side.locator('.changes-name').allTextContents()).sort().join(',')
  const button = (name) => side.getByRole('button', { name, exact: true })
  await until(async () => await names() === 'new.txt,one.txt,two.txt')
  const listed = async (name) => (await side.getByRole('region', { name, exact: true }).locator('.changes-name').allTextContents()).sort().join(',')
  check('with nothing staged, there is nothing to unstage', await button('Unstage all').count() === 0)

  await button('Stage all').waitFor()
  const same = await page.evaluate(() => {
    const look = (el) => { const s = getComputedStyle(el); return [s.color, s.fontSize, s.backgroundColor].join() }
    const [all, one] = [...document.querySelectorAll('.changes-group-head .mini')].map(look).concat(look(document.querySelector('.changes-index-action')))
    return all === one
  })
  check('its buttons look as those of a file do', same)
  await captureWindow(app, join(shots, 'changes-all.png'))
  await button('Stage all').click()
  check('Stage all stages what is listed, the new file with it', await until(() => git('diff', '--cached', '--name-only').trim() === 'new.txt\none.txt\ntwo.txt') &&
    await until(async () => await listed('Staged changes') === 'new.txt,one.txt,two.txt' && await names() === 'new.txt,one.txt,two.txt'))
  await button('Unstage all').click()
  check('Unstage all takes it all out again, and staged changes are not discarded from here', await button('Discard all…').count() === 0 &&
    await until(() => git('diff', '--cached', '--name-only') === '') && text('one.txt') === 'edited\n' && text('new.txt') === 'new\n')

  git('add', 'one.txt')
  put('one.txt', 'edited since\n')
  await until(async () => await names() === 'new.txt,one.txt,one.txt,two.txt')
  // What is staged and what is not are read apart. However late one answers, a row stays where it was
  // first shown: it must not move from under the pointer.
  await side.getByRole('tab', { name: /^Files/ }).click()
  await app.evaluate(({ ipcMain }) => {
    const read = ipcMain._invokeHandlers.get('changes:list')
    globalThis.readChanges = read
    ipcMain._invokeHandlers.set('changes:list', async (...args) => {
      if (args[2] === 'staged') await new Promise((done) => setTimeout(done, 1500))
      return read(...args)
    })
  })
  await page.evaluate(() => {
    window.rowPlaces = {}
    const look = () => {
      for (const row of document.querySelectorAll('.changes-file-row')) {
        if (getComputedStyle(row).visibility !== 'visible') continue
        const key = `${row.closest('[aria-label]')?.getAttribute('aria-label')}: ${row.querySelector('.changes-name')?.textContent}`
        ;(window.rowPlaces[key] ??= new Set()).add(Math.round(row.getBoundingClientRect().top))
      }
      window.rowLook = requestAnimationFrame(look)
    }
    look()
  })
  await side.getByRole('tab', { name: /^Changes/ }).click()
  await until(async () => await listed('Staged changes') === 'one.txt')
  await page.waitForTimeout(200)
  const places = await page.evaluate(() => {
    cancelAnimationFrame(window.rowLook)
    return Object.entries(window.rowPlaces).map(([row, tops]) => [row, [...tops]])
  })
  await app.evaluate(({ ipcMain }) => ipcMain._invokeHandlers.set('changes:list', globalThis.readChanges))
  check('rows stay where they are first shown, though what is staged answers late', places.length === 4 && places.every(([, tops]) => tops.length === 1), JSON.stringify(places))
  await questions.clear()
  await questions.sayNoTo('Discard all unstaged changes?')
  await button('Discard all…').click()
  await until(async () => (await questions.asked()).length > 0)
  const [asked = ''] = await questions.asked()
  check('it asks first, with how many are discarded and the names of the new ones', asked.includes('The changes in 2 files') && asked.includes('1 new file, not in Git yet, will be moved to the trash:\n"new.txt"') &&
    /is kept on this (computer|Mac) for 7 days/.test(asked), asked)
  check('told no, it leaves them', await until(() => button('Discard all…').isEnabled()) && text('two.txt') === 'edited\n' && text('new.txt') === 'new\n')
  await questions.sayNoTo(null)
  await button('Discard all…').click()
  check('told yes, files go back to what is staged and new ones are taken away', await until(() => text('one.txt') === 'edited\n' && text('two.txt') === 'start\n' && text('new.txt') === null) &&
    git('show', ':one.txt') === 'edited\n')
  check('only what is staged is left then, and nothing is said', await until(async () => await names() === 'one.txt' && await listed('Staged changes') === 'one.txt') && await side.locator('[role="alert"]').count() === 0)
  // What the edited files held was kept: it can be brought back.
  const keptNote = side.locator('.code-restored')
  check('a note says so, with the way to undo it', await until(async () => (await keptNote.innerText()).includes('Changes in 2 files discarded.')))
  await captureWindow(app, join(shots, 'changes-discarded.png'))
  await keptNote.getByRole('button', { name: 'Undo', exact: true }).click()
  check('undone, the files hold what they did, and what is staged is as it was', await until(() => text('one.txt') === 'edited since\n' && text('two.txt') === 'edited\n') && git('show', ':one.txt') === 'edited\n')
  check('they are in the list again and the note goes', await until(async () => await names() === 'one.txt,one.txt,two.txt' && await keptNote.count() === 0), await names())
  git('checkout', '--', '.')

  // Many new files, and one that another program lets nobody write (elsewhere than on Windows, in a folder that takes no change).
  git('commit', '-q', '-m', 'second')
  put('two.txt', 'edited\n')
  put('held/three.txt', 'edited\n')
  for (let i = 100; i < 300; i++) put(`many-${i}.txt`, 'new\n')
  const held = join(repo, 'held', 'three.txt')
  if (process.platform === 'win32') {
    const holder = spawn('powershell.exe', ['-NoProfile', '-Command', `$f = [IO.File]::Open('${held}', 'Open', 'Read', 'Read'); 'held'; Start-Sleep 120`], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    letGo = () => holder.kill()
    await new Promise((done) => holder.stdout.once('data', done))
  } else {
    chmodSync(dirname(held), 0o555)
    letGo = () => chmodSync(dirname(held), 0o755)
  }
  await until(async () => await side.locator('.changes-name').count() === 202)
  await questions.clear()
  const started = Date.now()
  await button('Discard all…').click()
  await until(async () => (await questions.asked()).length > 0)
  const [many = ''] = await questions.asked()
  check('of many new files the first ten are named', many.includes('200 new files') && many.includes('"many-109.txt" and 190 more') && !many.includes('many-110') && many.split('\n').length < 25, many)
  const alert = side.locator('[role="alert"]')
  await until(async () => await alert.count() > 0, 60_000)
  const said = (await alert.allTextContents()).join(' | ')
  check('one that could not be done is told, with how many were', said === 'Files discarded: 201. Left as they were: "held/three.txt".', said)
  console.log(`     200 new files to the trash, 2 files restored: ${Date.now() - started} ms`)
  check('the others are done, and it stays in the list', text('two.txt') === 'start\n' && text('many-299.txt') === null && await until(async () => await names() === 'three.txt'), await names())
  await captureWindow(app, join(shots, 'changes-all-left.png'))
  letGo()
  letGo = () => {}
  git('checkout', '--', '.')

  git('switch', '-q', '-c', 'other')
  put('clash.txt', 'theirs\n')
  git('commit', '-qam', 'theirs')
  git('switch', '-q', 'main')
  put('clash.txt', 'ours\n')
  git('commit', '-qam', 'ours')
  try { git('merge', 'other') } catch { /* it clashes */ }
  const clash = text('clash.txt')
  await until(async () => (await names()).includes('clash.txt'))
  check('with only a file that clashes, there is nothing to press for all', await until(async () => await button('Stage all').count() === 0 && await button('Discard all…').count() === 0))
  put('two.txt', 'edited\n')
  await button('Stage all').click()
  check('a file that clashes is left out', await until(() => git('diff', '--cached', '--name-only', '--diff-filter=M').trim() === 'two.txt') &&
    git('ls-files', '--unmerged').includes('clash.txt') && text('clash.txt') === clash)
} finally {
  letGo()
  await closeApp(app)
}
if (failed) process.exitCode = 1
