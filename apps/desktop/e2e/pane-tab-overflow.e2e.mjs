// Five tabs in a split pane, including short names and names with the same prefix.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { tempFolder } from './testData.mjs'

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = resolve(desktop, '../../.scratch/e2e')
const data = tempFolder('pane-tab-overflow-')
const sessions = ['API', 'Client · Accessibility', 'Client · Translations', 'UI', 'Client · Notifications'].map((title, i) => ({
  id: `s_${i}`, title, vendor: 'shell', cwd: data, createdAt: i,
}))
const tabs = sessions.map(s => s.id)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, sessions, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Workspace', layout: { kind: 'split', id: 'split', direction: 'row', sizes: [1, 1], children: [
    { kind: 'pane', id: 'left', sessionId: tabs[0], tabs },
    { kind: 'pane', id: 'right', sessionId: null },
  ] } }],
}))
const app = await electron.launch({
  executablePath: createRequire(join(desktop, 'package.json'))('electron'), args: [desktop],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
try {
  const page = await app.firstWindow()
  const header = page.locator('.pane-head.tabbed')
  const last = header.getByRole('tab').last()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1150, 700))
  await last.click()
  await page.waitForFunction(() => document.querySelector('.tab.on .tab-title')?.textContent === 'Client · Notifications')
  assert.equal(await header.getByRole('tab').count(), 5)
  const captureHeader = async (name) => {
    const rect = await header.boundingBox()
    const image = await app.evaluate(async ({ BrowserWindow }, rect) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents
      wc.invalidate()
      await new Promise(resolve => setTimeout(resolve, 400))
      return (await wc.capturePage(rect)).toPNG().toString('base64')
    }, { x: Math.floor(rect.x), y: Math.floor(rect.y), width: Math.floor(rect.width), height: Math.ceil(rect.height) })
    mkdirSync(shots, { recursive: true })
    writeFileSync(join(shots, name), Buffer.from(image, 'base64'))
  }
  await captureHeader('pane-tab-overflow.png')
  const grip = header.locator('.pane-grip')
  assert.ok((await grip.boundingBox()).width >= 20, 'the whole pane can still be grabbed')
  const opacity = () => grip.evaluate(el => getComputedStyle(el, '::after').opacity)
  await page.mouse.move(1, 1)
  const before = await grip.boundingBox()
  assert.equal(await opacity(), '0')
  await grip.hover()
  assert.notEqual(await opacity(), '0')
  assert.deepEqual(await grip.boundingBox(), before)

  const row = header.getByRole('tablist')
  const left = header.getByRole('button', { name: 'Scroll tabs left' })
  const right = header.getByRole('button', { name: 'Scroll tabs right' })
  const selectedFits = () => page.waitForFunction(() => {
    const tab = document.querySelector('.tab[aria-selected="true"]')
    const label = tab.querySelector('.tab-title')
    const viewport = tab.closest('.tab-row').getBoundingClientRect()
    const rect = tab.getBoundingClientRect()
    return rect.left >= viewport.left - 1 && rect.right <= viewport.right + 1 && label.scrollWidth <= label.clientWidth + 1
  })
  await selectedFits()
  assert.ok((await last.getAttribute('title')).includes(sessions.at(-1).title))
  // Even with the shared "Client · " clipped, the start of each distinguishing word is visible.
  for (const name of ['Accessibility', 'Translations']) {
    const title = row.getByRole('tab').filter({ hasText: `Client · ${name}` }).locator('.tab-title')
    assert.equal(await title.innerText(), `Client · ${name}`)
    const readable = await title.evaluate((el, word) => {
      const text = el.querySelector('.tab-name-full').firstChild
      const range = document.createRange()
      const offset = text.textContent.indexOf(word)
      range.setStart(text, offset)
      range.setEnd(text, offset + 3)
      const rest = el.querySelector('.tab-name-rest')
      return rest.dataset.text === word && range.getBoundingClientRect().width <= rest.clientWidth
    }, name)
    assert.ok(readable, name)
  }
  assert.ok(await left.isEnabled() && await right.isDisabled())
  // Depending on the font, the narrower strip beside the grip can take two presses.
  const end = await row.evaluate(el => el.scrollLeft)
  await left.click()
  await page.waitForFunction(x => document.querySelector('.tab-row').scrollLeft < x, end)
  if (await row.evaluate(el => el.scrollLeft > 0)) await left.click()
  await page.waitForFunction(() => document.querySelector('.tab-row').scrollLeft === 0)
  // The buttons follow the scrolling a moment later.
  await header.locator('button[aria-label="Scroll tabs left"]:disabled').waitFor()
  assert.ok(await right.isEnabled())
  assert.equal(await last.getAttribute('aria-selected'), 'true')
  await row.hover()
  await page.mouse.wheel(0, 100)
  await page.waitForFunction(() => document.querySelector('.tab-row').scrollLeft > 0)
  await right.click({ force: true })
  await selectedFits()

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(2100, 700))
  await left.waitFor({ state: 'hidden' })
  const widths = await row.getByRole('tab').evaluateAll(tabs => tabs.map(tab => tab.getBoundingClientRect().width))
  assert.ok(widths.every(w => w >= 88 && w <= 220) && widths[0] < widths[1], JSON.stringify(widths))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1150, 700))
  await left.waitFor({ state: 'visible' })
  await selectedFits()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(2100, 700))
  await left.waitFor({ state: 'hidden' })
  const api = row.getByRole('tab').filter({ hasText: 'API' })
  const ui = row.getByRole('tab').filter({ hasText: /^UI/ })
  await ui.dragTo(api, { targetPosition: { x: 3, y: 10 } })
  assert.equal(await row.getByRole('tab').first().locator('.tab-title').innerText(), 'UI')
  await api.click({ button: 'right' })
  await page.getByRole('menuitemcheckbox', { name: 'Pin tab', exact: true }).click()
  assert.equal(await row.getByRole('tab').first().locator('.tab-title').innerText(), 'API')
  assert.equal(await api.locator('.tab-x').count(), 0)
  await api.getByRole('img', { name: 'Pinned' }).waitFor()
  await captureHeader('pane-tab-pinned.png')
  await ui.click({ button: 'right' })
  await page.getByRole('menuitemradio', { name: 'Close other tabs' }).click()
  assert.deepEqual(await row.locator('.tab-title').allInnerTexts(), ['API', 'UI'])
  await api.click({ button: 'right' })
  await page.getByRole('menuitemcheckbox', { name: 'Unpin tab', exact: true }).click()
  await api.click()
  await api.getByRole('button', { name: 'Close tab API' }).waitFor()
  assert.equal(await api.getByRole('img', { name: 'Pinned' }).count(), 0)

  // The box a tab is renamed in is wider than its name. One press on the next tab keeps the name and shows that tab.
  await api.dblclick()
  const name = row.getByRole('textbox', { name: 'Session name' })
  await name.fill('Docs')
  const place = async (tab) => Math.round((await tab.boundingBox()).x)
  const renaming = await place(ui)
  await ui.click()
  await name.waitFor({ state: 'detached' })
  assert.equal(await ui.getAttribute('aria-selected'), 'true')
  assert.deepEqual(await row.locator('.tab-title').allInnerTexts(), ['Docs', 'UI'])
  // And the tabs close up once the press is over.
  await page.waitForFunction((x) => document.querySelectorAll('.tab-row .tab')[1].getBoundingClientRect().x < x - 50, renaming)
} finally {
  await app.close()
}
