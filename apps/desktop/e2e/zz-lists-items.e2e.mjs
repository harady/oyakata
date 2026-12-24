// A trial, not for main: the items' page with few and many items.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { closeApp, tempFolder } from './testData.mjs'
import { asksSince, changeTitles, compare, countAsks, launch, pressed, sleep, stopTitles, until, use } from './zz-lists.mjs'

await compare('items', { '20': [20, 5], '300': [300, 5], '300 in lines of 50': [300, 50] }, 1, async ([count, line]) => {
  const userData = tempFolder('lists-')
  const work = join(userData, 'work'); mkdirSync(work)
  const at = Date.now() - 3_600_000
  const sessions = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, vendor: 'shell', cwd: work, title: `Session s${i}`, createdAt: at, lastActiveAt: at }))
  writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2, chosenPermissions: true, sessions, workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'wb' }))
  // Half planned, each after the one before it in lines of so many; a tenth in progress; the rest closed.
  const planned = count / 2
  const items = Array.from({ length: count }, (_, i) => {
    const n = i + 1
    const state = n <= planned ? 'planned' : n <= planned + count / 10 ? 'active' : 'done'
    return { n, title: `An item to look at ${n}`, goal: 'What it is for, in a sentence or two of its own. '.repeat(3), state, owner: 'person', links: { sessions: state === 'active' ? ['s1'] : [], urls: ['https://example.com/a'] },
      log: Array.from({ length: 6 }, (_, k) => ({ at: at + k, by: 'person', what: 'Changed' })), createdAt: at + n, updatedAt: at + n, fromPerson: true, ...(state === 'planned' && i % line ? { after: n - 1 } : {}), ...(state === 'done' ? { closedAt: at + n, result: 'Done as asked' } : {}) }
  })
  writeFileSync(join(userData, 'items.json'), JSON.stringify({ lastN: count, items }))
  const { app, page, startMs } = await launch(userData)
  try {
    await until(async () => (await page.locator('.sidebar .side-nav', { hasText: 'Items' }).count()) > 0)
    await sleep(8000)
    await countAsks(app)
    const rest = await use(app, 15)
    const nav = "[...document.querySelectorAll('.sidebar .side-nav')].find((e) => e.textContent.includes('Items')).click()"
    const openMs = await pressed(page, nav, "document.querySelectorAll('.items-row').length > 0")
    const rows = await page.locator('.items-row').count()
    await asksSince(app)
    const still = await use(app, 15)
    const asks = await asksSince(app)
    await changeTitles(app, 's0'); await sleep(1000)
    const busy = await use(app, 15)
    await stopTitles(app)
    const rowMs = await pressed(page, `document.querySelector('#item-${planned - 1} .items-pick').click()`, "!!document.querySelector('.items-detail')")
    await changeTitles(app, 's0'); await sleep(1000)
    const busyOpen = await use(app, 15)
    await stopTitles(app)
    const addMs = await pressed(page, "[...document.querySelectorAll('.items-again')].find((e) => e.textContent.includes('Add item')).click()", "!!document.querySelector('.items-add input')")
    const keys = []
    for (let i = 0; i < 10; i++) keys.push(await pressed(page, `const e = document.querySelector('.items-add input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, 'x'.repeat(${i + 1})); e.dispatchEvent(new Event('input', { bubbles: true }))`))
    return { startMs, rows, 'rest: cpu window': rest['cpu window'], 'rest: cpu main': rest['cpu main'], 'MB window': rest['MB window'], 'open the page ms': openMs, 'page open: cpu window': still['cpu window'], 'page open, a title a second: cpu window': busy['cpu window'], 'page open: MB window': busy['MB window'],
      'open a row ms': rowMs, 'row open, a title a second: cpu window': busyOpen['cpu window'], 'open the form ms': addMs, 'a key in the form ms': keys.sort((a, b) => a - b)[5], asks }
  } finally { await closeApp(app) }
})
