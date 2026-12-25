// End-to-end check of handing off a chat a usage limit stopped, from where it says so: the agents that
// are here are offered, with how much of their limit is used, and one at its limit cannot be chosen; the
// new session gets the conversation; the chat then does not go on by itself for that limit, also with
// the setting that has every chat go on; one that could not be handed off keeps its choice; and an agent with
// more than one account takes over with its project's, named in the list. Drives a
// build of the app with Playwright.
//
// No real agent is started: Claude Code's, Codex's and Grok Build's commands are small stand-ins (written
// below), and the usage comes from a file.
//
//   pnpm build && pnpm e2e limit-hand-off

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('limit-hand-off-')
const claudeConfig = join(userData, 'claude')
const conversations = join(claudeConfig, 'projects', 'e2e')
mkdirSync(conversations, { recursive: true })
mkdirSync(shotsDir, { recursive: true })
const got = join(userData, 'codex.txt')
const usage = join(userData, 'usage.json')
// Codex has a second account, chosen last in one of the projects.
const second = join(userData, 'codex-second')
const home = join(userData, 'home.txt')
writeFileSync(usage, JSON.stringify([
  { vendor: 'codex', state: 'ok', readAt: -60_000, windows: [{ label: '5h', usedPercent: 34, resetsAt: 7_200_000 }, { label: 'Week', usedPercent: 12, resetsAt: 400_000_000 }] },
  { vendor: 'codex', account: second, state: 'ok', readAt: -60_000, windows: [{ label: '5h', usedPercent: 61, resetsAt: 7_200_000 }] },
  { vendor: 'grok', state: 'ok', readAt: -60_000, windows: [{ label: 'Week', usedPercent: 100, resetsAt: 400_000_000 }] },
]))

const go = join(userData, 'go')
// Claude Code: its 5-hour limit is reached whatever it is asked. What was said is in its own file, but for the chat "gone".
const claude = join(userData, 'claude.mjs')
writeFileSync(claude, `import { appendFileSync, existsSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.includes('--version')) console.log('2.1.334 (Claude Code)')
else if (args[0] === 'auth') console.log('{"loggedIn": true}')
else if (args.includes('stream-json')) {
  const who = process.cwd().split(/[\\\\/]/).pop()
  const value = (name) => args[args.indexOf(name) + 1]
  const id = args.includes('--session-id') ? value('--session-id') : value('--resume')
  const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
  const keep = (o) => who !== 'gone' && appendFileSync(${JSON.stringify(conversations)} + '/' + id + '.jsonl', JSON.stringify({ sessionId: id, ...o }) + '\\n')
  const resetsAt = Math.floor(Date.now() / 1000) + 3 * 3600
  let rest = ''
  let n = 0
  process.stdin.setEncoding('utf8').on('data', async (d) => {
    rest += d
    let i
    while ((i = rest.indexOf('\\n')) >= 0) {
      const m = JSON.parse(rest.slice(0, i))
      rest = rest.slice(i + 1)
      if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
      if (m.type !== 'user') continue
      const text = typeof m.message.content === 'string' ? m.message.content : m.message.content.map((c) => c.text ?? '').join('')
      keep({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: text } })
      out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
      while (text.includes('Hold') && !existsSync(${JSON.stringify(go)})) await new Promise((r) => setTimeout(r, 100))
      out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt, unifiedWindows: { five_hour: { utilization: 1, resetsAt } } } })
      out({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'completed' })
    }
  })
}
`)
// Codex writes down what it is sent.
const codex = join(userData, 'codex.mjs')
writeFileSync(codex, `import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const threadId = '12345678-1111-4222-8333-0123456789ab'
const out = (o) => console.log(JSON.stringify(o))
if (!process.argv.includes('app-server')) console.log('Logged in using ChatGPT')
else createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line)
  if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in' } })
  else if (m.method === 'thread/start') out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd } } })
  else if (m.method === 'turn/start') {
    appendFileSync(${JSON.stringify(home)}, JSON.stringify({ home: process.env.CODEX_HOME, text: m.params.input.map((i) => i.text ?? '').join('') }) + '\\n')
    appendFileSync(${JSON.stringify(got)}, m.params.input.map((i) => i.text ?? '').join(''))
    out({ id: m.id, result: { turn: { id: 'turn', status: 'inProgress' } } })
    out({ method: 'turn/completed', params: { threadId, turn: { id: 'turn', status: 'completed' } } })
  }
})
`)
const grok = join(userData, 'grok.mjs')
writeFileSync(grok, `console.log('You are logged in with grok.com.')\n`)

const names = ['work', 'gone', 'other']
for (const name of names) mkdirSync(join(userData, name))
const stateFile = join(userData, 'state.json')
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: names.map((name, i) => ({ id: name, vendor: 'claude', cwd: join(userData, name), title: name, createdAt: i + 1, view: 'chat', chatOnly: true })),
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1, 1], children: names.map((name) => ({ kind: 'pane', id: `p_${name}`, sessionId: name })) } }],
  activeWorkbenchId: 'wb',
  settings: { accounts: { codex: [{ name: 'Second', folder: second }] },
    rememberedAccounts: { [process.platform === 'win32' ? join(userData, 'other').replaceAll('\\', '/').toLowerCase() : join(userData, 'other')]: { codex: second } }, commands: { claude: `node "${claude}"`, codex: `node "${codex}"`, grok: `node "${grok}"`, antigravity: 'no-such-agent' } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const state = () => JSON.parse(readFileSync(stateFile, 'utf8'))
const saved = (id) => state().sessions.find((s) => s.id === id)?.limitWait
/** The account's folder Codex ran with when it was sent these words. */
const homeOf = (words) => existsSync(home) ? readFileSync(home, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).findLast((r) => r.text.includes(words))?.home : undefined
const brief = () => (existsSync(got) ? readFileSync(got, 'utf8') : '')

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1', CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: join(userData, 'codex-home'), GROK_HOME: join(userData, 'grok-home'), OYAKATA_USAGE_FIXTURE: usage },
})
try {
  const page = await app.firstWindow()
  const shot = async (name) => {
    const b64 = await app.evaluate(async ({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents
      wc.invalidate()
      await new Promise((r) => setTimeout(r, 400))
      return (await wc.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
  }
  const pane = (id) => page.locator('.pane').nth(names.indexOf(id))
  const bar = (id) => pane(id).locator('.limit-bar')
  const barSays = async (id) => (await bar(id).count()) ? bar(id).innerText() : ''
  const handOff = (id) => bar(id).locator('.limit-hand-off')
  const menu = page.locator('.limit-bar .options-menu')
  const items = () => menu.locator('.menu-item')
  const say = async (id, text) => {
    const box = page.locator(`.chat[data-session-id="${id}"] .composer textarea`)
    await box.fill(text)
    await box.press('Enter')
  }

  await page.locator('.chat[data-session-id="work"]').waitFor({ timeout: 40_000 })
  await say('work', 'Add a dark mode switch')
  check('a chat its limit stopped offers to hand off', await until(async () => (await handOff('work').innerText()) === 'Hand off…'), await barSays('work'))
  const words = await bar('work').locator(':scope > span').boundingBox()
  const button = await handOff('work').boundingBox()
  const paneBox = await pane('work').boundingBox()
  check('in a narrow pane the buttons go under the words, inside it', button.y >= words.y + words.height - 1 && button.x + button.width <= paneBox.x + paneBox.width, JSON.stringify([words, button, paneBox]))
  await handOff('work').click()
  await until(async () => (await items().count()) === 2 && (await menu.innerText()).includes('34%'))
  const offered = (await items().allInnerTexts()).map((x) => x.replace(/\s+/g, ' '))
  check('it offers the agents that are here, with their usage', offered.length === 2 && /^Codex .*34% used$/.test(offered[0]) && offered[1] === 'Grok Build At its limit', offered.join(' | '))
  const at = await menu.boundingBox()
  const width = await page.evaluate(() => innerWidth)
  check('its menu is inside the window', at.x >= 0 && at.x + at.width <= width, JSON.stringify(at))
  check('with nothing chosen to go on, it does not speak of it', !(await menu.innerText()).includes('not continue automatically'))
  check('an agent with more than one account says which', /^Codex Default account /.test(offered[0]), offered[0])
  await items().nth(1).click({ force: true })
  check('one at its limit cannot be chosen', (await items().nth(1).getAttribute('aria-disabled')) === 'true' && (await menu.count()) === 1 && state().sessions.length === 3)
  await page.keyboard.press('Escape')

  await bar('work').getByRole('button', { name: 'Continue when it resets' }).click()
  await until(() => saved('work'))
  await handOff('work').click()
  check('chosen to go on, it says that ends', await until(async () => (await menu.innerText()).includes('This chat will then not continue automatically.')))
  await shot('limit-hand-off-1-menu.png')
  await items().nth(0).click()
  check('the other agent gets the conversation in a new session', await until(() => brief().includes('User: Add a dark mode switch')), brief().slice(0, 200))
  check('with the account the list named', homeOf('User: Add a dark mode switch') === join(userData, 'codex-home'), homeOf(''))
  check('in the same folder', await until(() => state().sessions.some((s) => s.vendor === 'codex' && s.cwd === join(userData, 'work'))))
  check('and the chat no longer goes on by itself', await until(() => !saved('work')))
  await pane('work').locator('.tab[data-vendor="claude"]').click()
  check('it says who took over', await until(async () => (await barSays('work')).includes('Handed off to Codex.')) && (await handOff('work').count()) === 0, await barSays('work'))
  await shot('limit-hand-off-2-handed.png')
  await bar('work').getByRole('button', { name: 'Open the new session' }).click()
  check('and leads there', await until(async () => (await pane('work').locator('.tab.on').getAttribute('data-vendor')) === 'codex'))
  await pane('work').locator('.tab[data-vendor="claude"]').click()

  // Every chat a limit stops, once that is turned on: but not one whose work another has.
  await page.getByRole('button', { name: 'Settings' }).click()
  const modal = page.locator('.modal')
  await modal.getByRole('button', { name: 'Agents', exact: true }).click()
  await modal.getByRole('checkbox', { name: 'Continue chats when the usage limit resets' }).check()
  await until(() => state().settings?.continueLimitedChats === true)
  await page.keyboard.press('Escape')
  await say('work', 'One more thing')
  await say('other', 'Tidy the docs')
  check('with the setting on, another chat is to go on by itself', await until(() => saved('other')))
  await new Promise((r) => setTimeout(r, 1500))
  check('but not the one handed off', !saved('work') && (await barSays('work')).includes('Handed off to Codex.'), await barSays('work'))
  await bar('work').getByRole('button', { name: 'Continue when it resets' }).click()
  check('unless it is chosen again', await until(() => saved('work')))

  // One whose conversation cannot be read stays as it was.
  await say('gone', 'Rename the module')
  await until(() => saved('gone'))
  const before = brief()
  await page.evaluate(() => { window.alert = (m) => { window.__said = String(m) } })
  await handOff('gone').click()
  await items().nth(0).click()
  check('one that cannot be read is not handed off, and says so', await until(async () => String(await page.evaluate(() => window.__said)).includes('cannot be read now, so it was not handed off')))
  await new Promise((r) => setTimeout(r, 1000))
  check('it keeps its choice to go on', !!saved('gone') && brief() === before && state().sessions.length === 4 && (await handOff('gone').isEnabled()))

  // Where another account was chosen last, it takes over with that one: in both lists, and so it does.
  await pane('other').locator('.tab').first().click({ button: 'right' })
  await page.getByRole('menu', { name: 'Tab', exact: true }).getByRole('menuitem', { name: 'Hand off to', exact: true }).hover()
  const rows = page.getByRole('menu', { name: 'Hand off to', exact: true }).getByRole('menuitemradio')
  check("the tab's menu names the account", await until(async () => /^Codex Second$/.test((await rows.first().innerText()).replace(/\s+/g, ' '))), (await rows.allInnerTexts()).join('|'))
  await shot('limit-hand-off-3-tab-menu.png')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await handOff('other').click()
  check('so does the list of the limit, with the usage of that account', await until(async () => /^Codex Second .*61% used$/.test((await items().first().innerText()).replace(/\s+/g, ' '))), await menu.innerText())
  await shot('limit-hand-off-4-account.png')
  await items().nth(0).click()
  check('and the new session runs with it', await until(() => brief().includes('User: Tidy the docs')) && homeOf('User: Tidy the docs') === second && await until(() => state().sessions.some((s) => s.vendor === 'codex' && s.account?.folder === second)), homeOf(''))
  check('its name is at the foot of its pane', await until(async () => (await pane('other').locator('.pane-account:visible').innerText()) === 'Second'))

  // Asked for during a turn, with the project's account changed before it ends: the one it named is used.
  await pane('work').locator('.tab[data-vendor="claude"]').click()
  await say('work', 'Hold on to this')
  // What Claude Code tells the app through its hooks is posted from here.
  const hook = (name, more = {}) => fetch(JSON.parse(readFileSync(join(userData, 'session-hooks', 'work', 'claude-settings.json'), 'utf8')).hooks[name][0].hooks[0].url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: state().sessions.find((s) => s.id === 'work').vendorSessionId, ...more }) }).catch(() => {})
  await hook('UserPromptSubmit', { prompt: 'Hold on to this' })
  await until(async () => (await pane('work').locator('.composer .stop').count()) === 1)
  await pane('work').locator('.tab[data-vendor="claude"]').click({ button: 'right' })
  await page.getByRole('menu', { name: 'Tab', exact: true }).getByRole('menuitem', { name: 'Hand off to', exact: true }).hover()
  await until(async () => (await rows.count()) === 2)
  const named = (await rows.first().innerText()).replace(/\s+/g, ' ')
  await rows.first().hover()
  await rows.first().click()
  const waits = await until(async () => (await page.locator('.hand-off-waiting').count()) === 1)
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const start = page.locator('.new-page')
  await start.getByRole('radiogroup', { name: 'Folder' }).getByRole('radio', { name: /^work/ }).click()
  await start.getByRole('radiogroup', { name: 'Agent' }).getByRole('radio', { name: /Codex/ }).click()
  await start.locator('.account-chip').click()
  await page.locator('.menu-item', { hasText: 'Second' }).click()
  await start.locator('textarea').first().fill('Another account from now on')
  await start.locator('textarea').first().press('Enter')
  const changed = await until(() => homeOf('Another account from now on') === second, 40_000)
  const early = homeOf('User: Hold on to this')
  writeFileSync(go, '')
  await hook('Stop')
  check('a hand-off that waited uses the account it named, though another was chosen meanwhile', waits && !early && named === 'Codex Default account' && changed && await until(() => homeOf('User: Hold on to this'), 40_000) && homeOf('User: Hold on to this') === join(userData, 'codex-home'), JSON.stringify([waits, named, changed, homeOf('User: Hold on to this')]))
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} check(s) failed` : 'all checks passed')
process.exit(failed ? 1 : 0)
