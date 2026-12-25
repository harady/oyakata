// End-to-end check of the keys of the file editor, as each system has them (Ctrl on Windows and
// Linux; Option and Command on a Mac): moving and deleting by word and by line, finding and
// replacing, commenting, and typing in several places at once.
//
//   pnpm build && node e2e/editor-keys.e2e.mjs
//
// Runs hidden like the other checks, with a shell and one file.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rootArgs, tempFolder } from './testData.mjs'
import { command, mac } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'work')
mkdirSync(join(work, '.claude'), { recursive: true })
const shots = resolve(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })
writeFileSync(join(work, 'words.txt'), 'start\n')
const code = 'const one = 1\nconst two = 2\nconst One = one\n'
writeFileSync(join(work, 'code.ts'), code)
// A file that changes how the agent runs: shown to read only.
writeFileSync(join(work, '.claude', 'settings.json'), '{\n  "one": 1\n}\n')
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_work', vendor: 'shell', cwd: work, title: 'Work', createdAt: 1 }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_work' } }],
  activeWorkbenchId: 'wb',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ` (${detail})` : ''}`)
}
const until = async (ok, time = 5000) => {
  for (const end = Date.now() + time; Date.now() < end; await new Promise((done) => setTimeout(done, 50))) if (await ok()) return true
  return false
}
const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane').click({ position: { x: 40, y: 80 } })
  await page.keyboard.press(command('Control+Shift+L'))
  await page.getByRole('tab', { name: 'Files', exact: true }).click()
  await page.locator('.right-side .file-row[data-path="words.txt"]').dblclick()
  const lines = page.locator('.pane .file-editor:visible .view-lines')
  await lines.click()
  const text = async () => (await lines.innerText()).replace(/\u00a0/g, ' ').trimEnd()
  const word = mac ? 'Alt' : 'Control'
  /** The text once `keys` are pressed with the cursor at the end of the second line, `|` where the cursor is then. */
  const after = async (...keys) => {
    await page.keyboard.press(command('Control+a'))
    await page.keyboard.type('first\none two three')
    for (const key of keys) await page.keyboard.press(key)
    await page.keyboard.type('|')
    let [last, now] = ['', await text()]
    while (now !== last || !now.includes('|')) {
      await page.waitForTimeout(100)
      ;[last, now] = [now, await text()]
    }
    return now
  }
  const gives = async (name, keys, expected) => {
    const got = await after(...keys)
    check(`${name}: ${keys.join(', ')}`, got === expected, JSON.stringify(got))
  }
  await gives('to the word before', [`${word}+ArrowLeft`], 'first\none two |three')
  await gives('two words back', [`${word}+ArrowLeft`, `${word}+ArrowLeft`], 'first\none |two three')
  await gives('past the next word', ['Home', `${word}+ArrowRight`], 'first\none| two three')
  await gives('selects the word before', [`${word}+Shift+ArrowLeft`], 'first\none two |')
  await gives('deletes the word before', [`${word}+Backspace`], 'first\none two |')
  await gives('deletes two words', [`${word}+Backspace`, `${word}+Backspace`], 'first\none |')
  await gives('deletes the next word', ['Home', `${word}+Delete`], 'first\n| two three')
  if (mac) {
    await gives('to the start of the line', ['Meta+ArrowLeft'], 'first\n|one two three')
    await gives('to the end of the line', ['Home', 'Meta+ArrowRight'], 'first\none two three|')
    await gives('deletes to the start of the line', ['Meta+Backspace'], 'first\n|')
    await gives('deletes to the start from inside the line', ['Alt+ArrowLeft', 'Meta+Backspace'], 'first\n|three')
    await gives('joins the line before, at the start of one', ['Home', 'Meta+Backspace'], 'first|one two three')
    await gives('deletes to the end of the line', ['Home', 'Alt+ArrowRight', 'Meta+Delete'], 'first\none|')
    await gives('one step undoes it', ['Meta+Backspace', 'Meta+z', 'End'], 'first\none two three|')
  }

  // Lines, with the cursor on the second of three.
  const linux = process.platform === 'linux'
  const onLines = async (name, keys, expected) => {
    await page.keyboard.press(command('Control+a'))
    await page.keyboard.type('a\nb\nc')
    await page.keyboard.press('ArrowUp')
    for (const key of keys) await page.keyboard.press(key)
    await until(async () => (await text()) === expected)
    check(`${name}: ${keys.join(', ')}`, (await text()) === expected, JSON.stringify(await text()))
  }
  await onLines('moves the line up', ['Alt+ArrowUp'], 'b\na\nc')
  await onLines('moves the line down', ['Alt+ArrowDown'], 'a\nc\nb')
  await onLines('copies the line', [linux ? 'Control+Alt+Shift+ArrowDown' : 'Shift+Alt+ArrowDown'], 'a\nb\nb\nc')
  await onLines('deletes the line', [command('Control+Shift+K')], 'a\nc')

  // A file of code, saved by itself: what is typed in the find box never reaches it.
  await page.locator('.right-side .file-row[data-path="code.ts"]').dblclick()
  await until(async () => (await text()).includes('const two'))
  const file = join(work, 'code.ts')
  const disk = () => readFileSync(file, 'utf8')
  const saved = async (name, expected) => {
    await page.keyboard.press(command('Control+S'))
    await until(() => disk() === expected)
    check(name, disk() === expected, JSON.stringify(disk()))
  }
  const undo = async () => {
    for (let i = 0; i < 4; i++) await page.keyboard.press(command('Control+Z'))
    await until(async () => (await text()) === code.trimEnd())
  }
  const box = page.locator('.pane .file-editor:visible .find-widget.visible')
  const top = async () => {
    await lines.click()
    await page.keyboard.press(mac ? 'Meta+ArrowUp' : 'Control+Home')
  }
  await top()
  await page.keyboard.press(command('Control+F'))
  check('Ctrl+F opens the find box of the editor', await box.waitFor({ timeout: 5000 }).then(() => true, () => false))
  await page.keyboard.type('one')
  check('and counts what is typed there', await until(async () => /1 of 3/.test(await box.locator('.matchesCount').innerText())), await box.innerText())
  check('the icons of its buttons are there', await until(() => page.evaluate(() => [...document.fonts].some((font) => font.family.includes('codicon') && font.status === 'loaded'))))
  await page.screenshot({ path: join(shots, 'editor-find.png') })
  // Enter while an input method composes ends the word being written: it goes to no match.
  const input = await page.context().newCDPSession(page)
  await page.keyboard.press(command('Control+a'))
  await input.send('Input.imeSetComposition', { text: 'one', selectionStart: 3, selectionEnd: 3 })
  await input.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', code: 'Enter', windowsVirtualKeyCode: 229 })
  await input.send('Input.insertText', { text: 'one' })
  await page.waitForTimeout(300)
  check('Enter that ends a composed word goes to no other match', /1 of 3/.test(await box.locator('.matchesCount').innerText()), await box.locator('.matchesCount').innerText())
  await page.keyboard.press('Enter')
  check('Enter goes to the next match', await until(async () => /2 of 3/.test(await box.locator('.matchesCount').innerText())))
  await page.keyboard.press('Escape')
  check('Esc closes it', await box.waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false))
  await saved('nothing typed there is in the file', code)

  await top()
  await page.keyboard.press(mac ? 'Meta+Alt+F' : 'Control+H')
  await box.locator('.replace-part textarea').waitFor()
  await box.locator('.find-part textarea').fill('two')
  await box.locator('.replace-part textarea').fill('three')
  await page.screenshot({ path: join(shots, 'editor-replace.png') })
  await page.keyboard.press(command('Control+Alt+Enter'))
  await saved('replaces all of them', code.replace('two', 'three'))
  await page.keyboard.press('Escape')
  await undo()

  await top()
  await page.keyboard.press(command('Control+/'))
  await saved('Ctrl+/ comments the line', `// ${code}`)
  check('and does not open the list of shortcuts there', (await page.locator('.shortcut-sheet').count()) === 0)
  await page.keyboard.press(command('Control+/'))
  await saved('and takes the mark off again', code)

  await top()
  for (let i = 0; i < 2; i++) await page.keyboard.press(linux ? 'Shift+Alt+ArrowDown' : command('Control+Alt+ArrowDown'))
  await page.keyboard.type('x')
  await saved('types on three lines at once', code.replace(/^const/gm, 'xconst'))
  await page.keyboard.press('Escape')
  await undo()

  await top()
  for (let i = 0; i < 3; i++) await page.keyboard.press(command('Control+D'))
  await page.keyboard.type('let')
  await saved('Ctrl+D selects the next place with the same text too', code.replace(/^const/gm, 'let'))
  await undo()

  await page.locator('.right-side .file-row[data-path="code.ts"]').focus()
  await page.keyboard.press(command('Control+/'))
  check('outside the text Ctrl+/ opens the list of shortcuts', await page.locator('.shortcut-sheet').waitFor({ timeout: 5000 }).then(() => true, () => false))
  await page.keyboard.press('Escape')

  await page.locator('.right-side .file-row[data-path=".claude"]').click()
  await page.locator('.right-side .file-row[data-path=".claude/settings.json"]').dblclick()
  await until(async () => (await text()).includes('"one"'))
  await top()
  await page.keyboard.press(mac ? 'Meta+Alt+F' : 'Control+H')
  await page.keyboard.press(command('Control+F'))
  await box.waitFor()
  await page.keyboard.type('one')
  check('a file shown to read only is searched too', await until(async () => /1 of 1/.test(await box.locator('.matchesCount').innerText())))
  check('with nothing to replace it by', !(await box.locator('.replace-part').isVisible()))
  await page.keyboard.press('Escape')
  await page.keyboard.press(command('Control+/'))
  check('and Ctrl+/ there opens the list of shortcuts', await page.locator('.shortcut-sheet').waitFor({ timeout: 5000 }).then(() => true, () => false))
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
