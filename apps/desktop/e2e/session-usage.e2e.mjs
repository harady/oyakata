// End-to-end check of what the Resource manager says of each session: the memory and processor time
// it takes with all it has started, the heaviest first, and Stop for one session alone. One stopped
// says so where it is shown, a terminal or a chat, and starts again there, its conversation continued.
//
// No real agent is started: Claude Code is a stand-in. The heavy one starts a program that holds
// memory and keeps a processor busy for part of the time, as a build or a server of an agent does.
//
//   pnpm build && node e2e/session-usage.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { alive, closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = resolve(appDir, '../../.scratch/e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const folder = (name) => {
  const path = join(userData, name)
  mkdirSync(path)
  return path
}
const web = folder('frontend')
const docs = folder('docs')
const build = join(userData, 'build.mjs')
const buildPid = join(userData, 'build.pid')
writeFileSync(build, `
import { writeFileSync } from 'node:fs'
const held = Buffer.alloc(400 * 2 ** 20, 1)
writeFileSync(${JSON.stringify(buildPid)}, String(process.pid))
setInterval(() => { const end = Date.now() + 100; while (Date.now() < end) held[0]++ }, 200)
`)
const agent = join(userData, 'agent.mjs')
const startsFile = join(userData, 'starts.jsonl')
const conversations = join(userData, 'projects', 'e2e')
mkdirSync(conversations, { recursive: true })
writeFileSync(agent, `
import { spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth') process.exit(0)
if (args.length === 1 && args[0] === '--version') { console.log('2.1.333 (Claude Code)'); process.exit(0) }
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const id = value('--resume') ?? value('--session-id')
appendFileSync(${JSON.stringify(startsFile)}, JSON.stringify({ who: process.cwd().split(/[\\\\/]/).pop(), id, resumed: args.includes('--resume') }) + '\\n')
// As a chat: what is said is kept in the conversation's file, and answered.
if (args.includes('stream-json')) {
  const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
  const keep = (o) => appendFileSync(${JSON.stringify(conversations)} + '/' + id + '.jsonl', JSON.stringify({ sessionId: id, timestamp: new Date().toISOString(), ...o }) + '\\n')
  out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    for (let i; (i = rest.indexOf('\\n')) >= 0; ) {
      const m = JSON.parse(rest.slice(0, i))
      rest = rest.slice(i + 1)
      if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
      if (m.type !== 'user') continue
      const text = typeof m.message.content === 'string' ? m.message.content : m.message.content.map((c) => c.text ?? '').join('')
      const n = process.pid + '-' + Date.now()
      keep({ type: 'user', uuid: 'u' + n, message: { role: 'user', content: text } })
      const message = { id: 'm' + n, role: 'assistant', content: [{ type: 'text', text: 'Heard: ' + text }] }
      keep({ type: 'assistant', uuid: 'a' + n, message })
      out({ type: 'assistant', parent_tool_use_id: null, message })
      out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    }
  })
} else console.log('stand-in ready')
if (process.cwd().endsWith('frontend')) spawn(process.execPath, [${JSON.stringify(build)}], { stdio: 'ignore', windowsHide: true })
setInterval(() => {}, 1000)
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [
    { id: 's_docs', vendor: 'claude', cwd: docs, title: 'Write the guide', createdAt: 1, view: 'chat', chatOnly: true },
    { id: 's_web', vendor: 'claude', cwd: web, title: 'Build the page', createdAt: 2 },
    { id: 's_far', vendor: 'claude', cwd: 'ssh://dev-box/home/me/api', title: 'Fix the API', createdAt: 3 },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p_1', sessionId: 's_docs' }, { kind: 'pane', id: 'p_2', sessionId: 's_web' }] } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node "${agent}"` } },
}))
const language = process.env.OYAKATA_LANGUAGE === 'ja' ? 'ja' : 'en'
const app = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env: { ...process.env, CLAUDE_CONFIG_DIR: userData, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language } })
const page = await app.firstWindow()

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : `  (${detail})`}`)
}
const until = async (fn, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    if (await Promise.resolve().then(fn).catch(() => false)) return true
  }
  return false
}
const running = () => page.evaluate(async () => (await window.oyakata.sessionResources()).processes.map(({ id }) => id).sort().join())

try {
  await page.locator('.pane').first().waitFor({ timeout: 40_000 })
  check('both agents run, and one has started a build', await until(async () => (await running()) === 's_docs,s_web' && existsSync(buildPid), 60_000), await running())
  // No other machine is here to connect to: the app is made to say that one session runs on one.
  await app.evaluate(({ ipcMain }) => {
    const own = ipcMain._invokeHandlers.get('session:resources')
    ipcMain.removeHandler('session:resources')
    ipcMain.handle('session:resources', async (...args) => ({ ...(await own(...args)), elsewhere: ['s_far'] }))
  })
  const openManager = async () => {
    await page.getByRole('button', { name: language === 'ja' ? 'メニュー' : 'Menu', exact: true }).click()
    await page.getByRole('menuitem', { name: language === 'ja' ? '表示' : 'View', exact: true }).click()
    await page.getByRole('menuitem', { name: language === 'ja' ? 'リソースマネージャー…' : 'Resource manager…' }).click()
  }
  await openManager()
  const resources = page.locator('dialog.session-resources')
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent)
  check('it opens with the focus on Close, not on what ends the sessions', await until(async () => (await focused()) === (language === 'ja' ? '閉じる' : 'Close'), 5_000), String(await focused()))
  const rows = () => resources.locator('tbody tr').evaluateAll((all) => all.map((row) => [...row.cells].map((cell) => cell.innerText.replace(/\s+/g, ' ').trim())))
  check('each session is listed with what it takes', await until(async () => (await rows()).filter((row) => /^[\d.,]+ [MG]iB$/.test(row[2])).length === 2), JSON.stringify(await rows()))
  if (language === 'ja') await captureWindow(app, join(shotsDir, 'session-usage-ja.png'))
  else {
    await captureWindow(app, join(shotsDir, 'session-usage.png'))
    const list = await rows()
    const mib = (text) => parseFloat(text.replace(',', '')) * (text.endsWith('GiB') ? 1024 : 1)
    check('the one whose build holds 400 MiB is first, and has it counted', list[0][0].startsWith('Build the page') && mib(list[0][2]) > 400, JSON.stringify(list))
    check('the other takes less', list[1][0].startsWith('Write the guide') && mib(list[1][2]) < 400, JSON.stringify(list))
    check('its processor time is counted too', parseFloat(list[0][3]) > 0 && parseFloat(list[0][3]) > parseFloat(list[1][3]), JSON.stringify(list))
    check('one on another machine says so, with no figures', list[2][0].startsWith('Fix the API') && list[2][2] === 'On dev-box' && !/iB|%/.test(list[2].join()), JSON.stringify(list[2]))

    const pid = Number(readFileSync(buildPid, 'utf8'))
    const stop = resources.getByRole('button', { name: 'Stop Build the page' })
    await page.evaluate(() => { globalThis.oyakataTestSayNoTo = 'Build the page'; globalThis.oyakataTestDialogs = [] })
    await stop.click()
    const asked = await page.evaluate(() => { const said = globalThis.oyakataTestDialogs.join(); globalThis.oyakataTestSayNoTo = null; return said })
    check('Stop says first what ends', asked.includes('Stop "Build the page"?') && asked.includes('everything the agent started'), asked)
    check('and declined, it stops nothing', (await running()) === 's_docs,s_web' && alive(pid), await running())
    await stop.click()
    check('accepted, that session alone stops', await until(async () => (await running()) === 's_docs'), await running())
    check('with the build it started', await until(() => !alive(pid)))
    check('and the list is read again without it', await until(async () => (await rows()).map((row) => row[0].split(' ').slice(0, 2).join(' ')).join() === 'Write the,Fix the'), JSON.stringify(await rows()))
    check('nothing is said to be left running', !(await resources.getByRole('alert').count()))

    // Where it is shown, it says that it ended, and starts again.
    const startsOf = (who) => readFileSync(startsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((s) => s.who === who)
    const row = (name) => page.locator('.sidebar .session', { hasText: name })
    const pane = (n) => page.locator('.pane').nth(n)
    const again = (n) => pane(n).getByRole('button', { name: 'Restart', exact: true })
    check('the list of sessions says it ended, the other goes on', await until(async () => (await row('Build the page').innerText()).includes('Exited')) && !(await row('Write the guide').innerText()).includes('Exited'), await row('Build the page').innerText())
    await resources.getByRole('button', { name: 'Close' }).click()
    check('its terminal offers to start it again', await until(async () => (await again(1).count()) === 1), await pane(1).innerText())
    check('and says it was stopped, with no exit code', await until(async () => (await pane(1).innerText()).includes('[process stopped]'), 5_000) && !(await pane(1).innerText()).includes('exited with code'), await pane(1).innerText())
    await captureWindow(app, join(shotsDir, 'session-usage-one-stopped.png'))
    await again(1).click()
    check('started there, it runs again', await until(async () => (await running()) === 's_docs,s_web' && startsOf('frontend').length === 2), await running())

    // All of them, a chat too: its next message continues the conversation.
    const box = pane(0).locator('.composer textarea')
    await box.fill('First words')
    await box.press('Enter')
    check('a chat answers', await until(async () => (await pane(0).innerText()).includes('Heard: First words')), await pane(0).innerText())
    await openManager()
    await resources.getByRole('button', { name: 'Stop all' }).click()
    check('Stop all ends both, and both say so', await until(async () => (await running()) === '' && (await row('Build the page').innerText()).includes('Exited') && (await row('Write the guide').innerText()).includes('Exited')), `${await running()} ${await page.locator('.sidebar').innerText()}`)
    await resources.getByRole('button', { name: 'Close' }).click()
    await captureWindow(app, join(shotsDir, 'session-usage-stopped.png'))
    check('the terminal offers to start again', await until(async () => (await again(1).count()) === 1), await pane(1).innerText())
    check('and the chat too', await until(async () => (await again(0).count()) === 1), await pane(0).innerText())
    await again(0).click()
    check('the chat starts again with its conversation', await until(() => { const all = startsOf('docs'); return all.length === 2 && all[1].resumed && all[1].id === all[0].id }), JSON.stringify(startsOf('docs')))
    await box.fill('Second words')
    await box.press('Enter')
    check('and goes on with it', await until(async () => { const text = await pane(0).innerText(); return text.includes('Heard: First words') && text.includes('Heard: Second words') }), await pane(0).innerText())
  }
} finally {
  check('the app closes', await closeApp(app, 'usage'))
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exitCode = failed ? 1 : 0
