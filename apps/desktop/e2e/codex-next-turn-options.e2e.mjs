// End-to-end check that a model, effort or speed chosen while a Codex chat works on a turn goes with
// its next turn: the turn under way goes on as it was, the chip keeps naming what runs now with what
// the next turn takes beside it, and the next turn/start carries the choice. No real agent is started:
// the Codex command is a small stand-in that lists two models (`debug models`) and answers the
// app-server's requests, holding its reply to "slow" until told. Runs hidden.
//
//   pnpm build && pnpm e2e codex-next-turn-options

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const codexHome = join(userData, 'codex-home')
const work = join(userData, 'project')
mkdirSync(codexHome, { recursive: true })
mkdirSync(work, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const sentLog = join(userData, 'sent.log')
const finishSlow = join(userData, 'finish-slow')
const THREAD = '0a0b0c0d-1111-7222-8333-944455566690'

const model = (slug, name, priority, tiers) => ({
  slug, display_name: name, visibility: 'list', priority,
  supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }, { effort: 'high' }], default_reasoning_level: 'medium',
  service_tiers: tiers,
})
const models = [model('plain-model', 'Plain Model', 0, []), model('quick-model', 'Quick Model', 1, [{ id: 'priority', name: 'Fast', description: '2x speed' }])]
const fake = join(userData, 'fake-codex.mjs')
writeFileSync(fake, `import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (args.join(' ') === 'debug models') { console.log(JSON.stringify({ models: ${JSON.stringify(models)} })); process.exit(0) }
if (!args.includes('app-server')) { console.log('stand-in 1.2.3'); process.exit(0) }
const dir = join(process.env.CODEX_HOME, 'sessions', '2026', '12', '24')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'rollout-2026-12-24T09-00-00-${THREAD}.jsonl')
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const record = (type, payload) => appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\\n')
let turn = null
// As Codex does, a turn that names no model runs with the one the thread last took.
let current = 'plain-model'
let held = null
const finish = (id, text) => {
  out({ method: 'item/completed', params: { threadId: '${THREAD}', turnId: id, item: { type: 'agentMessage', id: 'm-' + id, text, phase: 'final_answer' } } })
  record('response_item', { type: 'message', role: 'assistant', id: 'm-' + id, content: [{ type: 'output_text', text }] })
  record('event_msg', { type: 'task_complete', turn_id: id })
  out({ method: 'turn/completed', params: { threadId: '${THREAD}', turn: { id, status: 'completed', error: null } } })
  if (turn === id) turn = null
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    appendFileSync(${JSON.stringify(sentLog)}, JSON.stringify(m) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.172.0 (fixtures)' } })
    else if (m.method === 'account/read') out({ id: m.id, result: { account: { type: 'chatgpt' } } })
    else if (m.method === 'account/rateLimits/read') out({ id: m.id, result: { rateLimits: { limitId: 'codex', primary: null, secondary: null } } })
    else if (m.method === 'config/read') out({ id: m.id, result: { config: {}, layers: [{ name: { type: 'user' }, config: { sandbox_workspace_write: { writable_roots: [], network_access: true } } }] } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') {
      record('session_meta', { id: '${THREAD}', cwd: m.params.cwd })
      out({ id: m.id, result: { thread: { id: '${THREAD}', cwd: m.params.cwd }, model: m.params.model ?? 'plain-model', sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' } })
    } else if (m.method === 'thread/read') {
      out({ id: m.id, result: { thread: { id: m.params.threadId, cwd: process.cwd(), status: { type: turn ? 'active' : 'idle' } } } })
    } else if (m.method === 'turn/interrupt') {
      out({ id: m.id, result: {} })
      if (held) { clearInterval(held); held = null }
      if (turn) {
        const id = turn
        turn = null
        out({ method: 'turn/completed', params: { threadId: '${THREAD}', turn: { id, status: 'interrupted', error: null } } })
      }
    } else if (m.method === 'turn/start') {
      const id = randomUUID()
      turn = id
      const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      out({ id: m.id, result: { turn: { id, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId: '${THREAD}', turn: { id, status: 'inProgress' } } })
      record('event_msg', { type: 'task_started', turn_id: id })
      if (m.params.model) current = m.params.model
      record('turn_context', { model: current })
      record('response_item', { type: 'message', role: 'user', id: 'u-' + id, content: [{ type: 'input_text', text }] })
      if (text === 'slow') {
        held = setInterval(() => {
          if (!existsSync(${JSON.stringify(finishSlow)})) return
          clearInterval(held)
          held = null
          finish(id, 'Done slowly.')
        }, 50)
      } else setTimeout(() => finish(id, 'Got it: ' + text), 50)
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`)
const codexCommand = process.platform === 'win32' ? `node "${fake}"` : `node '${fake}'`
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_codex', vendor: 'codex', cwd: work, title: 'Codex chat', createdAt: 1, view: 'chat', chatOnly: true, launch: { model: 'plain-model', effort: 'medium' } }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_codex' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: codexCommand } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}
const sent = () => (existsSync(sentLog) ? readFileSync(sentLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
const turnOf = (text) => sent().find((m) => m.method === 'turn/start' && m.params.input.some((x) => x.text === text))
const appServers = () => sent().filter((m) => m.method === 'initialize' && m.params.clientInfo?.version !== '0').length

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: process.env.OYAKATA_LANGUAGE ?? 'en', CODEX_HOME: codexHome, OYAKATA_KEEP_SESSIONS: '0' },
})
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  await page.waitForSelector('.chat', { timeout: 40000 })
  const chip = page.locator('.pane .model-chip')
  // A turn of 50 ms may end before its stop button shows: its answer is what says it ended.
  const answered = (text) => until(async () => (await page.locator('.pane').first().innerText()).includes(text))
  const chipText = async () => (await chip.innerText()).replace(/\s+/g, ' ').trim()
  const notes = async () => (await page.locator('.pane .chip-note').allInnerTexts()).map((s) => s.trim())
  check('the chat starts on its model', await until(async () => /Plain Model/.test(await chipText())), await chipText().catch(() => ''))
  const box = page.locator('.composer textarea')
  await box.fill('slow')
  await box.press('Enter')
  await page.locator('.composer .stop').waitFor()
  const before = appServers()
  const open = async () => {
    await chip.click()
    const menu = page.locator('.options-menu').first()
    await menu.locator('.menu-item', { hasText: 'Quick Model' }).waitFor({ timeout: 30_000 })
    return menu
  }
  // Mid-turn: another model, then its Fast tier, then another effort.
  let menu = await open()
  await menu.locator('.menu-item', { hasText: 'Quick Model' }).click()
  menu = await open()
  await menu.getByRole('group', { name: 'Speed' }).locator('.menu-item', { hasText: 'Fast' }).click()
  menu = await open()
  await captureWindow(app, join(shotsDir, 'codex-next-turn-menu.png'))
  await menu.locator('.menu-item', { hasText: 'Effort' }).hover()
  await page.locator('.options-menu.submenu[aria-label="Effort"]').locator('.menu-item', { hasText: 'High' }).click()
  await page.waitForTimeout(800)
  check('choosing them mid-turn starts nothing again, nor stops the turn', appServers() === before && !sent().some((m) => m.method === 'turn/interrupt') && (await page.locator('.composer .stop').count()) === 1)
  console.log(`chip mid-turn: ${await chipText()} | notes: ${JSON.stringify(await notes())}`)
  check('the chip still names what runs now', /Plain Model/.test(await chipText()) && !/Fast/.test(await chipText()), await chipText())
  check('and beside it, what the next turn takes', (await notes()).some((n) => /^Next turn: Quick Model · High · Fast$/i.test(n)), JSON.stringify(await notes()))
  await captureWindow(app, join(shotsDir, 'codex-next-turn-chip.png'))
  const note = page.locator('.pane .chip-note', { hasText: 'Next turn: Quick Model' })
  // Its words too: cut short in a narrow pane, they are read there.
  check('pointing at it says it whole, and how to use it now', /^Next turn: Quick Model · High · Fast\nTo use it now, stop this turn\.$/i.test(await note.getAttribute('title') ?? ''), String(await note.getAttribute('title')))
  menu = await open()
  check('and the menu says a change is used from the next turn', (await menu.locator('.menu-note').allInnerTexts()).includes('Used from its next turn.'), JSON.stringify(await menu.locator('.menu-note').allInnerTexts()))
  await page.keyboard.press('Escape')
  // In a pane 360 pixels wide the note gives way: the chips keep their names, and nothing leaves the pane.
  const paneWidth = () => page.locator('.pane').first().evaluate((el) => el.getBoundingClientRect().width)
  const narrowBy = Math.round(await paneWidth()) - 360
  const resize = (by) => app.evaluate(({ BrowserWindow }, by) => {
    const w = BrowserWindow.getAllWindows()[0]
    const [width, height] = w.getContentSize()
    w.setContentSize(width - by, height)
  }, by)
  await resize(narrowBy)
  await until(async () => Math.abs((await paneWidth()) - 360) < 4)
  await page.waitForTimeout(300)
  const fit = () => page.evaluate(() => {
    const pane = document.querySelector('.pane').getBoundingClientRect()
    const box = (sel) => {
      const el = document.querySelector('.pane ' + sel)
      const r = el.getBoundingClientRect()
      return { left: Math.round(r.left), right: Math.round(r.right), whole: el.scrollWidth <= el.clientWidth + 1 }
    }
    return { pane: [Math.round(pane.left), Math.round(pane.right)], model: box('.model-chip'), permission: box('.permission-chip'), note: box('.chip-note') }
  })
  const narrow = await fit()
  check('in a pane 360 pixels wide, the model and permission chips keep their whole names', narrow.model.whole && narrow.permission.whole, JSON.stringify(narrow))
  check('and nothing leaves the pane', [narrow.model, narrow.permission, narrow.note].every((b) => b.left >= narrow.pane[0] - 1 && b.right <= narrow.pane[1] + 1), JSON.stringify(narrow))
  await captureWindow(app, join(shotsDir, 'codex-next-turn-narrow.png'))
  await resize(-narrowBy)
  writeFileSync(finishSlow, '')
  await until(async () => (await page.locator('.composer .stop').count()) === 0)
  await box.fill('after')
  await box.press('Enter')
  check('the next turn takes the model, effort and speed chosen', await until(() => turnOf('after')?.params.model === 'quick-model' &&
    turnOf('after')?.params.effort === 'high' && turnOf('after')?.params.serviceTier === 'priority'), JSON.stringify(turnOf('after')?.params))
  await answered('Got it: after')
  check('then the chip names them, with nothing beside it', await until(async () => /Quick Model.*High.*Fast/i.test(await chipText()) &&
    !(await notes()).some((n) => n.startsWith('Next turn'))), `${await chipText()} ${JSON.stringify(await notes())}`)
  await box.fill('later')
  await box.press('Enter')
  check('and only that turn carries them (Codex keeps them for the turns after)', await until(() => turnOf('later') && !('model' in turnOf('later').params) && !('serviceTier' in turnOf('later').params)), JSON.stringify(turnOf('later')?.params))
  await answered('Got it: later')
  // Mid-turn again, a model with no Fast tier: it waits for the next turn too, with no restart asked.
  let asked = false
  page.on('dialog', (dialog) => {
    asked = true
    void dialog.dismiss()
  })
  rmSync(finishSlow, { force: true })
  await box.fill('slow')
  await box.press('Enter')
  await page.locator('.composer .stop').waitFor()
  const serversNow = appServers()
  menu = await open()
  await menu.locator('.menu-item', { hasText: 'Plain Model' }).click()
  await page.waitForTimeout(800)
  check('a model with no Fast tier chosen mid-turn asks for no restart, and starts nothing again', !asked && appServers() === serversNow, JSON.stringify({ asked, servers: appServers() }))
  check('it is what the next turn takes', await until(async () => (await notes()).some((n) => /^Next turn: Plain Model · High$/i.test(n))), JSON.stringify(await notes()))
  // Back to what runs now (its model, then its Fast tier): nothing waits for the next turn, so no note.
  menu = await open()
  await menu.locator('.menu-item', { hasText: 'Quick Model' }).click()
  check('its model chosen back, the next turn still goes without Fast', await until(async () => (await notes()).some((n) => /^Next turn: Quick Model · High$/i.test(n))), JSON.stringify(await notes()))
  menu = await open()
  await menu.getByRole('group', { name: 'Speed' }).locator('.menu-item', { hasText: 'Fast' }).click()
  check('chosen back to what runs now, the note goes', await until(async () => !(await notes()).some((n) => n.startsWith('Next turn'))), JSON.stringify(await notes()))
  writeFileSync(finishSlow, '')
  await until(async () => (await page.locator('.composer .stop').count()) === 0)
  // A turn's sandbox replaces the thread's whole: the network access of the user's own settings goes with it.
  await page.locator('.pane .permission-chip').click()
  await page.locator('.options-menu .menu-item', { hasText: 'Workspace' }).first().click()
  await page.waitForTimeout(800)
  await box.fill('allowed')
  await box.press('Enter')
  await until(() => !!turnOf('allowed'))
  const sandbox = turnOf('allowed')?.params.sandboxPolicy
  check('a permission chosen in the chat keeps the network access the user\'s settings allow', sandbox?.type === 'workspaceWrite' && sandbox.networkAccess === true, JSON.stringify(sandbox))
} finally {
  await app.close().catch(() => {})
}
if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
