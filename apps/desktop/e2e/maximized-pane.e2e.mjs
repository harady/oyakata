// End-to-end check of what is opened from a maximized pane: a file, a page or a session that goes to another
// pane is in sight, with all panes shown again; what stays in the pane leaves it maximized. The keys to the
// pane beside lead out of it too. And a session dragged from the sidebar to an edge leaves no empty pane.
//
//   pnpm build && node e2e/maximized-pane.e2e.mjs
//
// Runs hidden like layout.e2e.mjs: the window stays off screen and never takes the focus.

import { _electron as electron } from 'playwright-core'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { command } from './commandKey.mjs'
import { closeApp, tempFolder } from './testData.mjs'
import { sizeFirstWindow } from './windowSize.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder('maximized-pane-')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const cwd = join(userData, 'project')
const config = join(userData, 'claude-home')
mkdirSync(cwd)
writeFileSync(join(cwd, 'notes.md'), 'Some notes\n')
writeFileSync(join(cwd, 'report.html'), '<title>Report</title><p>The report</p>')
const server = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }); response.end('<title>Home page</title><h1>Home</h1>') })
await new Promise((done) => server.listen(0, '127.0.0.1', done))
const home = `http://127.0.0.1:${server.address().port}/`

const conversation = 'bfc7beec-c168-45c9-8ffc-135c29efffcb'
const logs = join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(logs, { recursive: true })
writeFileSync(join(logs, `${conversation}.jsonl`), [['user', 'Where are they?'], ['assistant', `[The notes](notes.md), [the report](report.html) and [the home page](${home}).`]]
  .map(([role, text], i) => JSON.stringify({ type: role, uuid: `r${i}`, sessionId: conversation, cwd, message: { role, content: [{ type: 'text', text }] } })).join('\n') + '\n')
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(standIn, "process.stdout.write('ready\\r\\n')\nprocess.stdin.resume()\n")

const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_chat', vendor: 'claude', cwd, title: 'The chat', createdAt: 1, view: 'chat', vendorSessionId: conversation },
    ...['Ann', 'Ben', 'Cid', 'Dan'].map((title, i) => ({ id: `s_${title}`, vendor: 'shell', cwd, title, createdAt: i + 2 })),
  ],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'split', id: 'n', direction: 'row', sizes: [0.5, 0.25, 0.25], children: [pane('p_chat', 's_chat'), pane('p_Ann', 's_Ann'), pane('p_Ben', 's_Ben')] } }],
  activeWorkbenchId: 'wb',
  settings: { commands: { claude: `node '${standIn}'` }, shell: `"${process.execPath}" "${standIn}"` },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
}
const until = async (fn, timeout = 10_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn().catch(() => false)) return true
  return false
}
const app = await electron.launch({
  executablePath: electronPath, args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: config },
})
const errors = []
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(15_000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.waitForSelector('.pane .tab', { timeout: 40_000 })
  await sizeFirstWindow(app, 1800, 1000)
  await page.locator('.md a, .md .file-link').first().waitFor({ timeout: 40_000 })

  /** Each pane, in the order of the page: its tabs (the one shown marked), and whether it is on screen. */
  const panes = () => page.evaluate(() => [...document.querySelectorAll('.pane')].map((p) => {
    const { width, height } = p.getBoundingClientRect()
    return { id: p.dataset.paneId, seen: width > 60 && height > 60, tabs: [...p.querySelectorAll('.tab')].map((t) => (t.classList.contains('on') ? '*' : '') + (t.querySelector('.tab-title')?.textContent ?? '')) }
  }))
  const said = async () => (await panes()).map((p) => `${p.tabs.join('+') || 'empty'}${p.seen ? '' : ' hidden'}`).join(', ')
  const allSeen = async () => (await panes()).every((p) => p.seen)
  const inSight = async (title) => (await panes()).some((p) => p.seen && p.tabs.includes(`*${title}`))
  const at = (id) => page.locator(`.pane[data-pane-id="${id}"]`)
  const maximize = async (id = 'p_chat') => {
    await at(id).locator('.tab').first().click()
    await at(id).getByRole('button', { name: 'Maximize' }).click()
    return until(async () => (await panes()).filter((p) => p.seen).length === 1)
  }
  const link = (text) => at('p_chat').locator('.md a, .md .file-link', { hasText: text }).first()
  const inUse = () => page.evaluate(() => document.querySelector('.pane.focused')?.dataset.paneId)
  /** Drags a session of the sidebar over a pane, to this part of its width and height. */
  const dragRow = async (title, id, x, y) => {
    const from = await page.locator('.sidebar .session', { hasText: title }).first().boundingBox()
    const to = await at(id).boundingBox()
    await page.mouse.move(from.x + 40, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + 60, from.y + from.height / 2 + 4, { steps: 3 })
    await page.mouse.move(to.x + to.width * x, to.y + to.height * y, { steps: 8 })
    await page.mouse.move(to.x + to.width * x + 2, to.y + to.height * y + 2)
    await page.waitForTimeout(200)
    await page.mouse.up()
  }

  check('one pane fills the workbench', await maximize(), await said())
  await link('The notes').click()
  check('a file opened from its chat is in sight, and so are all panes', (await until(() => inSight('notes.md'))) && (await allSeen()), await said())
  check('the chat is still the pane in use', (await inUse()) === 'p_chat', await inUse())

  await maximize()
  await link('The notes').click()
  check('the same file, open in another pane already, is in sight again', (await until(async () => (await inSight('notes.md')) && (await allSeen()))), await said())

  await maximize()
  await link('the report').click()
  check('a page of the folder opened from the chat is in sight', await until(async () => (await inSight('Preview of report.html')) && (await allSeen())), await said())

  await maximize()
  await link('the home page').click({ button: 'right' })
  await page.locator('.link-menu .menu-item', { hasText: 'Open in Oyakata' }).click()
  check('a web page opened from the chat is in sight', await until(async () => (await inSight('Home page')) && (await allSeen())), await said())

  // The keys to the pane beside: nowhere at the edge, else out of the maximized pane.
  await maximize()
  await at('p_chat').locator('.composer textarea').first().click()
  await page.keyboard.press(command('Control+Alt+ArrowLeft'))
  await page.waitForTimeout(500)
  check('with no pane on that side it stays maximized', (await panes()).filter((p) => p.seen).length === 1, await said())
  await page.keyboard.press(command('Control+Alt+ArrowRight'))
  check('the keys to the pane beside show all of them', await until(allSeen), await said())
  const keyboardIn = await page.evaluate(() => document.activeElement?.closest('.pane')?.dataset.paneId)
  check('and the keyboard is in that pane', keyboardIn !== 'p_chat' && keyboardIn === (await inUse()), `${keyboardIn}, in use ${await inUse()}`)

  // A session dropped on a maximized pane: among its tabs it stays maximized, at an edge all are shown.
  await maximize()
  await dragRow('Cid', 'p_chat', 0.5, 0.5)
  check('dropped in the middle, a session is the tab shown there', await until(() => inSight('Cid')), await said())
  check('and the pane is still maximized', (await panes()).filter((p) => p.seen).length === 1, await said())
  const before = (await panes()).length
  await dragRow('Dan', 'p_chat', 0.92, 0.5)
  check('dropped at its edge, a session is in sight, and so are all panes', await until(async () => (await inSight('Dan')) && (await allSeen())), await said())
  check('in a pane of its own', (await panes()).length === before + 1, await said())

  // Alone in its pane, a session dragged from the sidebar to an edge of another: that pane goes.
  const count = (await panes()).length
  await dragRow('Ben', 'p_chat', 0.5, 0.92)
  check('dragged from the sidebar to an edge, a session leaves no empty pane behind',
    await until(async () => !(await panes()).some((p) => p.id === 'p_Ben' || !p.tabs.length) && (await inSight('Ben')) && (await panes()).length === count), await said())
  check('and that is what is saved', await until(async () => {
    const empty = (n) => (n.kind === 'pane' ? !n.sessionId : n.children.some(empty))
    const { layout } = JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).workbenches[0]
    return JSON.stringify(layout).includes('s_Ben') && !JSON.stringify(layout).includes('p_Ben') && !empty(layout)
  }))
  check('nothing on the page failed', errors.length === 0, errors.join(' / '))
} finally {
  check('the app closes at the end', await closeApp(app, 'maximized pane end'))
  server.close()
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
