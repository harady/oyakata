// End-to-end check of putting a workbench away whole: from its row's menu it leaves the list with its
// sessions stopped, asking first only when something would be lost sight of; Undo brings it back; the
// archive lists it as one row that opens to its sessions, over a restart too; and restored from there it
// is arranged as it was. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/workbench-archive.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. The sessions that run are shells, so no agent's CLI is needed.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { questionsOf } from './dialogs.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shots = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 15_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(200)
  }
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))

const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)
const notes = join(work, 'notes.txt')
writeFileSync(notes, 'First line.\n')
const notesTab = `file:${notes}`
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
const session = (id, title, more = {}) => ({ id, vendor: 'shell', cwd: work, title, createdAt: 1, ...more })
const sale = {
  id: 'wb_sale', name: 'Autumn sale', color: 'pink', group: 'Shop',
  layout: {
    kind: 'split', id: 'n_1', direction: 'row', sizes: [0.35, 0.65],
    children: [
      { kind: 'pane', id: 'p_a', sessionId: 's_sums', tabs: ['s_page', 's_sums'] },
      { kind: 'pane', id: 'p_b', sessionId: 's_mail', tabs: ['s_mail', 's_shared', notesTab] },
    ],
  },
}
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    session('s_main', 'Main work'), session('s_shared', 'Shared terminal'),
    session('s_page', 'Coupon page'), session('s_sums', 'Discount sums'), session('s_mail', 'Mail'),
    session('s_read', 'Not read yet', { vendor: 'claude', unread: true, personReply: true, yourTurnAt: 5 }),
  ],
  workbenches: [
    { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_main', tabs: ['s_main', 's_shared'] } },
    sale,
    { id: 'wb_quiet', name: 'Quiet one', asleep: true, layout: { kind: 'pane', id: 'p_2', sessionId: 's_read' } },
  ],
  activeWorkbenchId: 'wb_main',
}))
/** How a workbench is arranged: its panes' tabs, the one shown in each, and their sizes. */
const arrangement = (w) => w && JSON.stringify([w.name, w.color, w.group, w.layout.sizes, (w.layout.children ?? [w.layout]).map((p) => [p.sessionId, p.tabs ?? [p.sessionId]])])
const archivedNow = () => saved().archivedWorkbenches ?? []
const sessionNow = (id) => saved().sessions.find((s) => s.id === id)

const launch = async (data = userData, more = {}) => {
  const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', ...more } })
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })
  return { app, page }
}
const shot = async (app, file) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.invalidate()
    return (await contents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shots, file), Buffer.from(png, 'base64'))
}
const row = (page, name) => page.locator('.workbench-list:not(.archived-workbenches) .workbench', { has: page.locator('.wb-name', { hasText: name }) })
const archivedRow = (page, name) => page.locator('.archived-workbenches .workbench', { has: page.locator('.wb-name', { hasText: name }) })
const item = (page) => page.locator('.workbench-menu .menu-item', { hasText: /^Archive workbench/ })
const archive = async (page, name) => {
  await row(page, name).click({ button: 'right' })
  await item(page).click()
}
const choose = async (page, target, name) => {
  await target.click({ button: 'right' })
  await page.getByRole('menuitem', { name }).click()
}

// As it was when it was last put away, with the file in front.
let left = ''
try {
  {
    const { app, page } = await launch()
    const questions = questionsOf(page)
    try {
      await row(page, 'Autumn sale').focus()
      await page.keyboard.press('Shift+F10')
      const picked = () => page.evaluate(() => document.activeElement.querySelector('.mi-label')?.textContent ?? document.activeElement.className)
      check('its menu opens with the keyboard, and takes it', await until(async () => (await picked()) === 'Open in new window', 3_000), await picked())
      await page.keyboard.press('ArrowDown')
      check('the arrows go through it', (await picked()) === 'Rename…', await picked())
      await page.keyboard.press('Escape')
      check('Esc gives the keyboard back to the row', (await picked()) === 'workbench', await picked())
      await row(page, 'Autumn sale').click({ button: 'right' })
      check('the menu says how many sessions stop, without the one another workbench shows', (await item(page).textContent()).includes('Stops its sessions (3)'), await item(page).textContent())
      await shot(app, 'workbench-archive-1-menu.png')
      await questions.clear()
      await item(page).click()
      check('put away, it leaves the list', await until(async () => (await row(page, 'Autumn sale').count()) === 0))
      check('with nothing at work, nothing is asked', (await questions.asked()).length === 0, JSON.stringify(await questions.asked()))
      const note = page.locator('.archive-undo')
      check('a note says so, and where it is found later', (await note.textContent()).includes('Archived "Autumn sale". You can restore it from Archived at any time.'), await note.textContent())
      check('it is saved whole, its sessions archived with it', await until(() => arrangement(archivedNow()[0]) === arrangement(sale) && ['s_page', 's_sums', 's_mail'].every((id) => sessionNow(id).archived)))
      check('the terminal another workbench shows stays', !sessionNow('s_shared').archived && JSON.stringify(saved().workbenches[0].layout.tabs) === JSON.stringify(['s_main', 's_shared']))
      await note.getByRole('button', { name: 'Undo' }).click()
      check('Undo brings it back to its place, arranged as it was', await until(() => !archivedNow().length && saved().workbenches.map((w) => w.id).join() === 'wb_main,wb_sale,wb_quiet' && arrangement(saved().workbenches[1]) === arrangement(sale)), JSON.stringify(saved().workbenches))
      check('and leaves the workbench shown as it is', saved().activeWorkbenchId === 'wb_main')

      // An answer not read yet: asked about by name, and a no leaves it all.
      const more = page.locator('.workbench-list .more-sessions button')
      if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click()
      await questions.sayNoTo('Archive the workbench')
      await archive(page, 'Quiet one')
      check('an answer not read yet is asked about by name', await until(async () => (await questions.asked()).some((q) => q.includes('Archive the workbench "Quiet one"?') && q.includes('“Your turn”: Not read yet'))), JSON.stringify(await questions.asked()))
      await sleep(600)
      check('a no leaves it', (await row(page, 'Quiet one').count()) === 1 && !archivedNow().length)
      await questions.sayNoTo(null)
      await archive(page, 'Quiet one')
      check('a yes puts it away', await until(() => archivedNow().map((w) => w.id).join() === 'wb_quiet'))

      // What is not saved in one of its files is asked about first; kept, nothing is put away.
      await row(page, 'Autumn sale').click()
      await page.locator('.pane .tab.file-tab', { hasText: 'notes.txt' }).click()
      await page.evaluate(() => {
        localStorage.setItem('oyakata.editor.autoSave', 'off')
        window.dispatchEvent(new StorageEvent('storage', { key: null }))
      })
      const lines = page.locator('.pane .file-editor .view-lines')
      await lines.waitFor({ timeout: 20_000 })
      await lines.click()
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+End' : 'Control+End')
      await page.keyboard.type('Not saved.')
      await until(async () => (await lines.innerText()).replace(/\u00a0/g, ' ').includes('Not saved.'))
      await questions.clear()
      await questions.sayNoTo('Discard unsaved changes')
      await archive(page, 'Autumn sale')
      check('a file not saved is asked about', await until(async () => (await questions.asked()).some((q) => q.includes('Discard unsaved changes') && q.includes('notes.txt'))), JSON.stringify(await questions.asked()))
      await sleep(600)
      check('kept, the workbench stays with its words and its sessions', (await row(page, 'Autumn sale').count()) === 1 && archivedNow().length === 1 && !sessionNow('s_mail').archived && (await lines.innerText()).replace(/\u00a0/g, ' ').includes('Not saved.'))
      await questions.sayNoTo(null)
      await archive(page, 'Autumn sale')
      check('shown in this window, it is put away too', await until(async () => archivedNow().length === 2 && saved().activeWorkbenchId === 'wb_main' && (await row(page, 'Autumn sale').count()) === 0))
      left = arrangement(archivedNow().find((w) => w.id === 'wb_sale'))
      check('with the file that was in front', left.includes('"file:'), left)
      check('what was discarded is not written', readFileSync(notes, 'utf8') === 'First line.\n')
      await row(page, 'Main').click({ button: 'right' })
      check('the last workbench is not offered to be put away', (await page.locator('.workbench-menu').count()) === 1 && (await item(page).count()) === 0)
      await page.keyboard.press('Escape')
    } finally {
      await app.close()
    }
  }
  {
    const { app, page } = await launch()
    const questions = questionsOf(page)
    try {
      const head = page.getByRole('region', { name: 'Archived' }).locator('.project-toggle')
      check('started again, the archive counts each as one', await until(async () => (await head.textContent()).includes('Archived (2)')), await head.textContent())
      await head.click()
      check('they are listed, the last put away first', (await page.locator('.archived-workbenches .wb-name').allInnerTexts()).join() === 'Autumn sale,Quiet one', (await page.locator('.archived-workbenches .wb-name').allInnerTexts()).join())
      const today = await page.evaluate(() => new Date().toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' }))
      check('each with the day it was put away', (await archivedRow(page, 'Autumn sale').locator('time').textContent()) === today, await archivedRow(page, 'Autumn sale').locator('time').textContent())
      await archivedRow(page, 'Autumn sale').click()
      const inside = page.locator('.archived-workbenches .wb-sessions .session')
      check('pressed, it shows its sessions', (await inside.allInnerTexts()).join() === 'Coupon page,Discount sums,Mail', (await inside.allInnerTexts()).join())
      await shot(app, 'workbench-archive-2-list.png')
      await choose(page, archivedRow(page, 'Autumn sale'), 'Restore workbench')
      check('restored, it is shown, arranged as it was', await until(() => saved().activeWorkbenchId === 'wb_sale' && arrangement(saved().workbenches.find((w) => w.id === 'wb_sale')) === left), JSON.stringify(saved().workbenches))
      check('its sessions are back in the list', ['s_page', 's_sums', 's_mail'].every((id) => !sessionNow(id).archived))
      await page.locator('.pane .tab', { hasText: 'Mail' }).click()
      check('and its terminals start again', await until(async () => (await page.locator('.pane .xterm').count()) >= 2))

      // One of its sessions brought back on its own: it was the last, so the row goes with it.
      await archivedRow(page, 'Quiet one').click()
      await inside.filter({ hasText: 'Not read yet' }).click({ button: 'right' })
      await page.getByRole('menuitemradio', { name: /^Unarchive/ }).click()
      check('the last of its sessions brought back takes its row with it', await until(() => !saved().archivedWorkbenches && !sessionNow('s_read').archived))

      // Removed from the archive, with its sessions; Undo brings both back to it.
      await archive(page, 'Autumn sale')
      await until(() => archivedNow().length === 1)
      if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click()
      await questions.clear()
      await choose(page, archivedRow(page, 'Autumn sale'), 'Remove…')
      check('removing it says that its sessions go too', await until(async () => (await questions.asked()).some((q) => q.includes('Remove the archived workbench "Autumn sale" and its sessions (3)?'))), JSON.stringify(await questions.asked()))
      check('it and its sessions are gone', await until(() => !saved().archivedWorkbenches && !['s_page', 's_sums', 's_mail'].some(sessionNow)))
      await page.locator('.archive-undo').getByRole('button', { name: 'Undo' }).click()
      check('Undo puts both back in the archive', await until(() => archivedNow()[0]?.name === sale.name && ['s_page', 's_sums', 's_mail'].every((id) => sessionNow(id)?.archived)), JSON.stringify(archivedNow()))
      // With the keyboard only: each row's menu takes the keyboard, and gives it back.
      const keysAt = () => page.evaluate(() => {
        const e = document.activeElement
        return `${e.closest('.archived-workbenches') ? 'archived ' : ''}${e.classList[0] ?? e.tagName}: ${(e.querySelector('.wb-name, .mi-label, .s-title') ?? e).textContent}`
      })
      await archivedRow(page, 'Autumn sale').focus()
      await page.keyboard.press('Shift+F10')
      check('its menu opens with the keyboard, and takes it', await until(async () => (await keysAt()) === 'menu-item: Restore workbench', 3_000), await keysAt())
      await page.keyboard.press('Escape')
      check('Esc gives the keyboard back to the row', (await keysAt()) === 'archived workbench: Autumn sale', await keysAt())
      if ((await archivedRow(page, 'Autumn sale').getAttribute('aria-expanded')) !== 'true') await page.keyboard.press('Enter')
      await inside.filter({ hasText: 'Mail' }).focus()
      await page.keyboard.press('Shift+F10')
      check('so does the menu of a session in it', await until(async () => (await keysAt()) === 'menu-item: Unarchive', 3_000), await keysAt())
      await page.keyboard.press('Escape')
      check('and Esc gives it back too', (await keysAt()) === 'archived session: Mail', await keysAt())
      await archivedRow(page, 'Autumn sale').focus()
      await page.keyboard.press('Shift+F10')
      await until(async () => (await keysAt()) === 'menu-item: Restore workbench', 3_000)
      await page.keyboard.press('Enter')
      check('restored with it, the keyboard is on its row in the list', await until(async () => (await keysAt()) === 'workbench: Autumn sale', 5_000), await keysAt())
      check('from where it can be restored still', await until(() => saved().workbenches.find((w) => w.id === 'wb_sale')?.layout.children.map((p) => (p.tabs ?? [p.sessionId]).length).join() === '2,3'), JSON.stringify(saved().workbenches))
    } finally {
      await app.close()
    }
  }
  // What came back with its workbench is not among the closed tabs any more: the one closed before is.
  {
    const data = tempFolder()
    writeFileSync(join(data, 'state.json'), JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions: [session('s_main', 'Main work'), session('s_side', 'Side work'), session('s_job', 'Job work')],
      workbenches: [
        { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_side', tabs: ['s_main', 's_side'] } },
        { id: 'wb_job', name: 'Job', layout: { kind: 'pane', id: 'p_2', sessionId: 's_job', tabs: ['s_job', 'web:w_job'] } },
      ],
      browserPages: [{ id: 'w_job', url: 'http://127.0.0.1:9/job', title: 'Job page' }],
      activeWorkbenchId: 'wb_main',
    }))
    const { app, page } = await launch(data, { OYAKATA_KEEP_SESSIONS: '0' })
    questionsOf(page)
    try {
      const tabs = () => page.locator('.pane .tab-title').allInnerTexts()
      await page.locator('.pane .tab', { hasText: 'Side work' }).getByRole('button', { name: /^Close tab/ }).click()
      await until(async () => (await tabs()).join() === 'Main work')
      await archive(page, 'Job')
      await until(async () => (await row(page, 'Job').count()) === 0)
      await page.locator('.archive-undo').getByRole('button', { name: 'Undo' }).click()
      await until(async () => (await row(page, 'Job').count()) === 1)
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+T' : 'Control+Shift+T')
      check('after Undo, the tab opened again is the one closed before, not a page that is open', await until(async () => (await tabs()).join() === 'Main work,Side work'), (await tabs()).join())
    } finally {
      await app.close()
    }
  }
  // Two years of jobs in the archive: opening it stays quick.
  {
    const data = tempFolder()
    const jobs = Array.from({ length: 100 }, (_, i) => i)
    const ids = (i) => [0, 1, 2, 3].map((n) => `s_${i}_${n}`)
    writeFileSync(join(data, 'state.json'), JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions: [session('s_main', 'Main work'), ...jobs.flatMap((i) => ids(i).map((id) => session(id, `Session ${id}`, { archived: true, archivedAt: 1000 + i })))],
      workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_main' } }],
      archivedWorkbenches: jobs.map((i) => ({ id: `wb_${i}`, name: `Job ${i}`, color: 'blue', archivedAt: 1000 + i, layout: { kind: 'pane', id: `p_${i}`, sessionId: ids(i)[0], tabs: ids(i) } })),
      activeWorkbenchId: 'wb_main',
    }))
    const { app, page } = await launch(data, { OYAKATA_KEEP_SESSIONS: '0' })
    try {
      const head = page.getByRole('region', { name: 'Archived' }).locator('.project-toggle')
      await until(async () => (await head.textContent()).includes('Archived (100)'))
      const took = await head.evaluate((button) => new Promise((resolve) => {
        const from = performance.now()
        button.click()
        const look = () => (document.querySelectorAll('.archived-workbenches .workbench').length === 100 ? resolve(performance.now() - from) : requestAnimationFrame(look))
        look()
      }))
      check('a hundred of them open at once', took < 500, `${Math.round(took)} ms`)
      console.log(`     100 rows in ${Math.round(took)} ms`)
    } finally {
      await app.close()
    }
  }
} catch (error) {
  check('the check ran to its end', false, String(error?.stack ?? error))
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
