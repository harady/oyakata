// End-to-end check of the keys that move and delete by word and by line in the file editor, as each
// system has them (Ctrl on Windows and Linux; Option and Command on a Mac).
//
//   pnpm build && node e2e/editor-keys.e2e.mjs
//
// Runs hidden like the other checks, with a shell and one file.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rootArgs, tempFolder } from './testData.mjs'
import { command, mac } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'work')
mkdirSync(work)
writeFileSync(join(work, 'words.txt'), 'start\n')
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
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
