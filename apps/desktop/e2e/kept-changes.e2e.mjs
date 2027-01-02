// End-to-end check that coming back to the Changes list shows it as it was: the files at once, the
// open diff and how far down it had been read; that nothing is staged from the old list before Git
// has been read again; and that what changed meanwhile then shows.
//
//   pnpm build && node e2e/kept-changes.e2e.mjs
//
// Runs hidden like the other checks, with a plain shell as the session.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const repo = join(userData, 'app')
mkdirSync(repo)
const git = (...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, windowsHide: true })
const names = Array.from({ length: 80 }, (_, i) => `f${String(i).padStart(3, '0')}.txt`)
for (const name of names) writeFileSync(join(repo, name), 'one\n')
git('init', '-q', '-b', 'main')
git('add', '.')
git('commit', '-q', '-m', 'first')
for (const name of names) writeFileSync(join(repo, name), 'one\ntwo\n')
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's', vendor: 'shell', cwd: repo, title: 'First', createdAt: Date.now() - 3_600_000 }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's' } }],
  activeWorkbenchId: 'wb',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ` (${detail})` : ''}`)
}
const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', DO_NOT_TRACK: '1' } })
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane').first().click({ position: { x: 60, y: 120 } })
  await page.keyboard.press(command('Control+Shift+L'))
  const side = (name) => page.getByRole('tab', { name, exact: true }).click()
  await side('Changes')
  const body = page.locator('.right-side-body')
  const rows = body.locator('.changes-file')
  await rows.nth(79).waitFor()
  const until = async (read, ok) => {
    let got
    for (let i = 0; i < 100; i++) {
      got = await read()
      if (ok(got)) break
      await page.waitForTimeout(100)
    }
    return got
  }
  const list = body.locator('.changes-view')
  const top = () => list.evaluate((el) => el.scrollTop)

  // A diff is opened, and the list read further down.
  await rows.filter({ hasText: 'f002.txt' }).locator('.changes-name').click()
  await body.locator('.diff').first().waitFor()
  await list.evaluate((el) => { el.scrollTop = 900 })
  await page.waitForTimeout(500)
  const was = await top()
  check('the list scrolls', was > 500, `${was}`)

  await side('Files')
  await body.locator('.file-row').first().waitFor()
  // Each state the "Stage all" button is drawn in, from the moment the list is asked for again.
  await page.evaluate(() => {
    const seen = (window.stageAll = [])
    const look = () => {
      const button = [...document.querySelectorAll('.right-side-body button')].find((b) => b.textContent === 'Stage all')
      if (button && seen[seen.length - 1] !== button.disabled) seen.push(button.disabled)
    }
    new MutationObserver(look).observe(document.querySelector('.right-side-body'), { subtree: true, childList: true, attributes: true })
  })
  const began = Date.now()
  await side('Changes')
  await rows.nth(79).waitFor()
  console.log(`SEEN ms until the list is back: ${Date.now() - began}`)
  const states = await until(() => page.evaluate(() => window.stageAll), (got) => got.at(-1) === false)
  check('nothing is staged from the old list until Git is read again', states[0] === true && states.at(-1) === false, JSON.stringify(states))
  const diffs = rows.filter({ hasText: 'f002.txt' }).locator('.diff')
  const open = await until(() => diffs.count(), (count) => count === 1)
  check('the open diff is open again', open === 1, `${open}`)
  // The place holds once the diff above it is read too.
  await page.waitForTimeout(500)
  const now = await top()
  check('the list is where it was being read', Math.abs(now - was) < 2, `${was} then ${now}`)

  // A file changed back while the list was out of sight is gone from it once read again.
  await side('Files')
  writeFileSync(join(repo, 'f000.txt'), 'one\n')
  await side('Changes')
  const left = await until(() => rows.count(), (count) => count === 79)
  check('what changed meanwhile shows', left === 79, `${left}`)

  // Written to since its diff was shown (the file is changed and the button pressed before the list
  // has heard of it): the button does nothing but show the new diff and say so.
  const asked = []
  page.on('dialog', (dialog) => { asked.push(dialog.message()); void dialog.accept() })
  const staged = () => git('diff', '--cached', '--name-only').toString().trim()
  const row = (name) => rows.filter({ hasText: name })
  const said = body.getByRole('alert').getByText('The diff changed. Review it and try again.')
  await row('f002.txt').scrollIntoViewIfNeeded()
  const shows = (text) => until(async () => (await row('f002.txt').locator('.diff').allTextContents()).join('').includes(`+ ${text}`), Boolean)
  await shows('two')
  await until(() => row('f002.txt').getByRole('button', { name: 'Stage f002.txt', exact: true }).isEnabled(), Boolean)
  const pressedAfterWriting = async (text, button) => {
    await button.scrollIntoViewIfNeeded()
    writeFileSync(join(repo, 'f002.txt'), `one\ntwo\n${text}\n`)
    await button.dispatchEvent('click')
    return { refused: await until(() => said.count(), (count) => count > 0), shown: await shows(text) }
  }
  let got = await pressedAfterWriting('three', row('f002.txt').getByRole('button', { name: 'Stage f002.txt', exact: true }))
  check('Stage on a diff that has changed stages nothing, and shows the new one', got.refused > 0 && got.shown && staged() === '', JSON.stringify({ ...got, staged: staged() }))

  await page.waitForTimeout(1500)
  got = await pressedAfterWriting('four', row('f002.txt').getByRole('button', { name: 'Discard changes in f002.txt' }))
  check('nor is it discarded, or asked about', got.refused > 0 && got.shown && asked.length === 0, JSON.stringify({ ...got, asked }))

  await page.waitForTimeout(1500)
  got = await pressedAfterWriting('five', body.getByRole('button', { name: 'Stage all', exact: true }))
  check('nor by Stage all', got.refused > 0 && got.shown && staged() === '', JSON.stringify({ ...got, staged: staged() }))

  // While the file goes on being written, the buttons do not blink off and on, nor stay off.
  await page.waitForTimeout(1500)
  await page.evaluate(() => {
    const off = (window.turnedOff = [])
    const look = () => {
      for (const button of document.querySelectorAll('.right-side-body .changes-group button.mini'))
        if (button.disabled && /^(Stage|Discard)/.test(button.textContent)) off.push(button.textContent)
    }
    window.watching = new MutationObserver(look)
    window.watching.observe(document.querySelector('.right-side-body'), { subtree: true, childList: true, attributes: true })
  })
  for (let i = 0; i < 12; i++) {
    writeFileSync(join(repo, 'f002.txt'), `one\ntwo\nwritten ${i}\n`)
    await page.waitForTimeout(250)
  }
  await shows('written 11')
  const off = await page.evaluate(() => { window.watching.disconnect(); return window.turnedOff })
  check('the buttons stay on while the file is written to', off.length === 0, `${off.length} ${off[0]}`)
  await page.waitForTimeout(1500)
  await row('f002.txt').getByRole('button', { name: 'Stage f002.txt', exact: true }).click()
  const now2 = await until(async () => staged(), (names) => names === 'f002.txt')
  check('and once it reads as shown, Stage stages it', now2 === 'f002.txt', now2)

  // A note being written on a line the file then loses: once the new diff is shown, it goes on being read.
  const noted = row('f003.txt')
  await noted.scrollIntoViewIfNeeded()
  await noted.locator('.changes-name').click()
  const line = noted.locator('.diff-line', { hasText: '+ two' })
  await line.hover()
  await line.getByRole('button', { name: 'Add a note on line 2' }).click()
  const box = noted.getByRole('textbox', { name: 'Note' })
  await box.fill('half written')
  const reads = async (text) => until(async () => (await noted.locator('.diff').allTextContents()).join('').includes(text), Boolean)
  writeFileSync(join(repo, 'f003.txt'), 'shorter\n')
  await noted.getByRole('button', { name: 'Stage f003.txt', exact: true }).dispatchEvent('click')
  await reads('+ shorter')
  writeFileSync(join(repo, 'f003.txt'), 'shortest\n')
  check('a diff that lost the line of a note being written goes on being read', await reads('+ shortest'))
  // The focus is elsewhere when the line comes back: the box comes with its words and does not take it.
  await side('Changes')
  await page.getByRole('tab', { name: 'Changes', exact: true }).focus()
  writeFileSync(join(repo, 'f003.txt'), 'one\ntwo\n')
  const words = await until(async () => (await box.count()) ? box.inputValue() : null, (value) => value !== null)
  check('the box is back with its words when the line is', words === 'half written', `${words}`)
  check('without taking the focus', !(await box.evaluate((el) => el === document.activeElement)))

  // Other words on the line of that number: the words written are not put on them, and stay for their own line.
  const replaced = async () => {
    writeFileSync(join(repo, 'f003.txt'), 'shorter\n')
    await noted.getByRole('button', { name: 'Stage f003.txt', exact: true }).dispatchEvent('click')
    await reads('+ shorter')
    writeFileSync(join(repo, 'f003.txt'), 'one\nanother\n')
    await reads('+ another')
    await page.waitForTimeout(500)
  }
  await replaced()
  check('a note being written is not put on other words of the same line number', (await box.count()) === 0)
  writeFileSync(join(repo, 'f003.txt'), 'one\ntwo\n')
  const again = await until(async () => (await box.count()) ? box.inputValue() : null, (value) => value !== null)
  check('and is back on its own words', again === 'half written', `${again}`)

  // A line added above while the list is away: the box follows its words to the next number.
  await side('Files')
  writeFileSync(join(repo, 'f003.txt'), 'zero\none\ntwo\n')
  await side('Changes')
  await noted.scrollIntoViewIfNeeded()
  await reads('+ zero')
  const moved = await until(async () => (await box.count()) ? box.inputValue() : null, (value) => value !== null)
  await page.waitForTimeout(600)
  const keys = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('oyakata.noteDrafts') ?? '{}')))
  check('a line added above, the words written are on their line still', moved === 'half written' && keys.length === 1 && keys[0].endsWith(',3,"two"]'), JSON.stringify({ moved, keys }))
  // Where two lines have those words, and neither at that number, it is not known which: no box.
  writeFileSync(join(repo, 'f003.txt'), 'shorter\n')
  await noted.getByRole('button', { name: 'Stage f003.txt', exact: true }).dispatchEvent('click')
  await reads('+ shorter')
  writeFileSync(join(repo, 'f003.txt'), 'two\nx\ny\ntwo\n')
  await reads('+ x')
  await page.waitForTimeout(500)
  check('with the words on two other lines, there is no box', (await box.count()) === 0)
  await replaced()
  const other = noted.locator('.diff-line', { hasText: '+ another' })
  await other.hover()
  await other.getByRole('button', { name: 'Add a note on line 2' }).click()
  const fresh = await box.inputValue()
  await page.waitForTimeout(600)
  const kept = await page.evaluate(() => localStorage.getItem('oyakata.noteDrafts') ?? '')
  check('a note begun on the other words starts empty, and the first is still kept', fresh === '' && kept.includes('half written'), JSON.stringify({ fresh, kept }))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
