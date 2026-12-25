// Save a file under another name from Files, keeping the original and any edits.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { captureWindow } from './captureWindow.mjs'
import { command } from './commandKey.mjs'
import { questionsOf } from './dialogs.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const executablePath = createRequire(join(appDir, 'package.json'))('electron')
const shots = resolve(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })

for (const language of ['en', 'ja']) {
  const ja = language === 'ja'
  const data = tempFolder()
  const work = join(data, 'Documents')
  mkdirSync(join(work, 'Drafts'), { recursive: true })
  const original = join(work, 'Summary.txt')
  const copy = join(work, 'Handout.txt')
  const text = 'Garden supplies'
  writeFileSync(original, text)
  writeFileSync(join(work, 'Notes.txt'), 'Another file')
  writeFileSync(join(data, 'state.json'), JSON.stringify({
    version: 2,
    sessions: [{ id: 's_work', vendor: 'shell', cwd: work, title: 'Documents', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_work' } }],
    activeWorkbenchId: 'wb',
  }))

  const app = await electron.launch({ executablePath, args: [appDir, ...rootArgs], env: {
    ...process.env, OYAKATA_HIDDEN: '1', OYAKATA_USER_DATA: data, OYAKATA_LANGUAGE: language, OYAKATA_SAVE_COPY_TO: copy,
  } })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(12000)
    const questions = questionsOf(page)
    await page.locator('.pane .xterm').first().waitFor()
    await page.locator('.topbar .side-toggle').click()
    const row = name => page.locator(`.file-tree .file-row[data-path="${name}"]`)
    const menu = page.locator('.link-menu')
    const save = menu.getByText(ja ? '名前を付けて保存…' : 'Save as…', { exact: true })
    const rightClick = async name => {
      await row(name).click({ button: 'right' })
      await menu.waitFor()
    }
    await rightClick('Drafts')
    assert.equal(await save.count(), 0)
    await page.keyboard.press('Escape')
    await row('Summary.txt').dblclick()
    const editor = page.locator('.pane .file-editor .view-lines')
    await editor.waitFor()
    await rightClick('Summary.txt')
    await save.waitFor()
    await captureWindow(app, join(shots, 'save-file-copy-' + language + '.png'))
    await save.click()
    await row('Handout.txt').waitFor()
    assert.equal(readFileSync(copy, 'utf8'), text)
    assert.equal(readFileSync(original, 'utf8'), text)
    assert.equal(await page.locator('.tab.file-tab.on .tab-title').textContent(), 'Summary.txt')

    await page.getByRole('button', { name: ja ? 'ファイルエディターのオプション' : 'File editor options' }).click()
    await page.getByRole('menuitemcheckbox', { name: ja ? '自動保存' : 'Auto save' }).click()
    await editor.click()
    await page.keyboard.press(command('Control+End'))
    await page.keyboard.type(' list')
    await page.locator('.file-editor-bar').waitFor()
    const attempt = async (source, destination, expected) => {
      await questions.clear()
      await app.evaluate((_e, path) => { process.env.OYAKATA_SAVE_COPY_TO = path }, destination)
      await rightClick(source)
      await save.click()
      await page.waitForFunction(word => JSON.stringify(globalThis.oyakataTestDialogs ?? []).includes(word), expected)
    }
    const another = join(work, 'Another.txt')
    await attempt('Summary.txt', another, ja ? '先に変更を保存してから' : 'Save your changes before saving a copy.')
    assert.equal(existsSync(another), false)
    await attempt('Notes.txt', original, ja ? '保存先のファイルに未保存の変更' : 'The destination has unsaved changes.')
    assert.equal(readFileSync(original, 'utf8'), text)
    await editor.click()
    await page.keyboard.press(command('Control+KeyS'))
    await page.locator('.file-editor-bar').waitFor({ state: 'hidden' })
    assert.equal(readFileSync(original, 'utf8'), text + ' list')
    assert.equal(readFileSync(copy, 'utf8'), text)
    // Exercise the native dialog path without showing an OS window. One request per
    // action, with no second question in the app. The files and the copy are real.
    await questions.clear()
    await app.evaluate(({ dialog }) => {
      delete process.env.OYAKATA_SAVE_COPY_TO
      dialog.showSaveDialog = async (first, second) => {
        globalThis.picks.push(second ?? first)
        return globalThis.choice
      }
    })
    const pick = async (filePath, canceled = false) => {
      await app.evaluate((_e, choice) => {
        globalThis.picks = []
        globalThis.choice = choice
      }, { filePath, canceled })
      assert.equal(await page.evaluate(path => window.oyakata.saveCopy(path), original), '')
      const requests = await app.evaluate(() => globalThis.picks)
      assert.equal(requests.length, 1)
      assert.ok(requests[0].defaultPath.endsWith('Summary.txt'))
      assert.ok(requests[0].properties.includes('showOverwriteConfirmation'))
    }
    await pick(copy, true)
    assert.equal(readFileSync(copy, 'utf8'), text)
    await pick(copy)
    assert.equal(readFileSync(copy, 'utf8'), text + ' list')
    await pick(original)
    assert.equal(readFileSync(original, 'utf8'), text + ' list')
    assert.deepEqual(await questions.asked(), [])
    console.log('PASS', language, 'Save as keeps both files and checks edits at either end')
  } finally {
    await closeApp(app)
  }
}
