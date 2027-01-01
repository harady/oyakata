// End-to-end check of a workbench removed while another window shows it with a file not saved (auto save
// off): it is removed from that window only, which asks about the file once; a no leaves all as it was.
// Once with a workbench free for that window to show next, once with none. Hidden like layout.e2e.mjs.
//
//   pnpm build && node e2e/workbench-unsaved-elsewhere.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'
import { questionsOf } from './dialogs.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await Promise.resolve().then(test).catch(() => false)) return true
  return false
}
const pane = (id, sessionId, tabs) => ({ kind: 'pane', id, sessionId, ...(tabs ? { tabs } : {}) })

async function run(free) {
  const as = free ? 'with a workbench free' : 'with none free'
  const data = tempFolder()
  const folder = join(data, 'site')
  mkdirSync(folder)
  const note = join(folder, 'note.txt')
  writeFileSync(note, 'first line\n')
  const shell = join(data, 'shell.mjs')
  writeFileSync(shell, `process.stdout.write('ready\\r\\n> ')\nprocess.stdin.resume()\n`)
  const S = (id, title, n) => ({ id, vendor: 'shell', cwd: folder, title, createdAt: n })
  writeFileSync(join(data, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [S('s_1', 'One', 1), S('s_2', 'Two', 2)],
    workbenches: [
      { id: 'wA', name: 'Alpha', layout: pane('p1', 's_1') },
      { id: 'wB', name: 'Beta', layout: pane('p2', 'file:' + note, ['file:' + note, 's_2']) },
      ...(free ? [{ id: 'wC', name: 'Gamma', layout: pane('p3', null) }] : []),
    ],
    activeWorkbenchId: 'wA',
    settings: { shell: `"${process.execPath}" "${shell}"` },
  }))
  const names = () => JSON.parse(readFileSync(join(data, 'state.json'), 'utf8')).workbenches.map((w) => w.name)
  const app = await electron.launch({
    executablePath: createRequire(join(appDir, 'package.json'))('electron'),
    args: [...rootArgs, appDir],
    env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(data, 'claude-home'), OYAKATA_KEEP_SESSIONS: '0' },
  })
  try {
    const main = await app.firstWindow()
    main.setDefaultTimeout(10_000)
    await main.waitForSelector('.pane .tab')
    const coming = app.waitForEvent('window')
    await main.evaluate(() => window.oyakata.openWindow('wB'))
    const second = await coming
    second.setDefaultTimeout(10_000)
    const lines = second.locator('.file-editor .view-lines')
    await lines.waitFor()
    await second.getByRole('button', { name: 'File editor options' }).first().click()
    const auto = second.getByRole('menuitemcheckbox', { name: 'Auto save' })
    if ((await auto.getAttribute('aria-checked')) === 'true') await auto.click()
    await second.keyboard.press('Escape')
    await lines.click()
    await second.keyboard.press('Control+End')
    await second.keyboard.type('words not saved yet')
    const typed = async () => (await lines.innerText()).replace(/\u00a0/g, ' ').includes('words not saved yet')
    await until(typed)
    await sleep(1500)
    check(`${as}: the words are in the editor, not on the disk`, (await typed()) && readFileSync(note, 'utf8') === 'first line\n')
    const remove = async (page) => {
      await page.locator('.workbench-list li', { hasText: 'Beta' }).first().hover()
      await page.getByRole('button', { name: 'Remove workbench Beta' }).click()
    }
    const there = questionsOf(second)
    await main.waitForFunction(() => document.querySelector('.workbench-list .wb-elsewhere'))

    await remove(main)
    await sleep(1500)
    check(`${as}: removed from the other window, it stays, and its window shows the words still`, names().includes('Beta') && !second.isClosed() && (await typed()) && (await there.asked()).length === 0, JSON.stringify([names(), second.isClosed() || await there.asked()]))
    if (second.isClosed()) return

    await there.clear()
    await there.sayNoTo('Discard')
    await remove(second)
    await sleep(2500)
    const asked = await there.asked()
    check(`${as}: removed from its own, the file is asked about once, and a no leaves all as it was`, asked.filter((q) => q.includes('Discard')).length === 1 && names().includes('Beta') && (await typed()), JSON.stringify([asked, names()]))

    await there.clear()
    await there.sayNoTo(null)
    await remove(second)
    check(`${as}: a yes removes it`, await until(() => !names().includes('Beta')), names().join())
    if (free) check(`${as}: its window shows the free one`, await until(async () => (await second.locator('.workbench-list .workbench[aria-current="true"]').innerText()).includes('Gamma')))
    else check(`${as}: its window closes`, await until(() => second.isClosed()))
  } finally {
    await closeApp(app)
  }
}
await run(true)
await run(false)
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
