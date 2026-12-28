// MCP servers with more than one account of an agent: the settings show those of one account, and say
// which one a server is added to before it is; a sign-in waited for is there still after a look at
// another account; and a chat signs in for the account it runs with. With
// stand-ins for the agents: no real account is used, no server is started and no sign-in opens.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = resolve(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })
const root = tempFolder()
const folder = (name) => {
  const path = join(root, name)
  mkdirSync(path, { recursive: true })
  return path
}
const userData = folder('data')
const shop = folder('shop')
const homes = { claude: { usual: folder('claude-usual'), work: folder('claude-work') }, codex: { usual: folder('codex-usual'), work: folder('codex-work') } }
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const claudeHeld = (which) => join(homes.claude[which], 'servers.json')
const codexHeld = (which) => join(homes.codex[which], 'fake-mcp.json')
for (const which of ['usual', 'work']) {
  writeFileSync(claudeHeld(which), JSON.stringify([`${which}-notes`]))
  writeFileSync(codexHeld(which), JSON.stringify({ version: 1, projectFolder: join(shop, '.codex'), user: { [`${which}-docs`]: { command: 'npx', args: [] } }, project: {}, auth: {}, asked: [] }))
}
const log = join(root, 'claude.log')
appendFileSync(log, '')

// Claude Code: its servers are in its account's folder, and a chat says one of them needs sign-in.
const claude = join(root, 'claude.mjs')
writeFileSync(claude, `import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
const home = process.env.CLAUDE_CONFIG_DIR
const held = join(home, 'servers.json')
/** Held back until the file of this name is gone. */
const wait = async (name) => { while (existsSync(join(home, name))) await new Promise((r) => setTimeout(r, 50)) }
if (args.includes('--version')) { console.log('2.1.358 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true })); process.exit(0) }
if (args[0] === 'mcp') {
  appendFileSync(${JSON.stringify(log)}, JSON.stringify({ home, args: args.slice(1) }) + '\\n')
  await wait(args[1] + '-waits')
  const servers = JSON.parse(readFileSync(held, 'utf8'))
  const signed = existsSync(join(home, 'signed-in'))
  if (args[1] === 'list') for (const name of servers) console.log(name + (name === 'tracker' ? ': https://example.com/mcp - ' + (signed ? '✔ Connected' : '! Needs authentication') : ': npx ' + name + ' - ✔ Connected'))
  if (args[1] === 'login') writeFileSync(join(home, 'signed-in'), '')
  if (args[1] === 'add') writeFileSync(held, JSON.stringify([...servers, args[args.indexOf('--') - 1]]))
  process.exit(0)
}
if (!args.includes('stream-json')) process.exit(0)
let rest = ''
process.stdin.setEncoding('utf8').on('data', (data) => {
  rest += data
  for (let i; (i = rest.indexOf('\\n')) >= 0; ) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type !== 'control_request') continue
    const response = m.request.subtype === 'mcp_status' ? { mcpServers: [{ name: 'tickets', status: 'needs-auth' }] } : {}
    console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } }))
  }
})
`)
const work = (vendor) => ({ name: 'Work', folder: homes[vendor].work })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_chat', vendor: 'claude', cwd: shop, title: 'Shop', createdAt: 1, view: 'chat', chatOnly: true, account: work('claude') }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_chat' } }],
  activeWorkbenchId: 'wb',
  settings: {
    commands: { claude: `node "${claude}"`, codex: `node "${join(appDir, 'e2e', 'fakeCodexMcp.mjs')}"` },
    accounts: { claude: [work('claude')], codex: [work('codex')] },
    // Chosen for Claude Code before; nothing was for Codex.
    lastAccounts: { claude: homes.claude.work },
  },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
}
const until = async (test, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await test()) return true
  return false
}

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: homes.claude.usual, CODEX_HOME: homes.codex.usual },
})
try {
  const page = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1180, 900))

  // In a chat, signing in to a server is for the account the chat runs with.
  const box = page.locator('.composer textarea')
  await box.waitFor()
  await box.fill('/mcp')
  await box.press('Enter')
  await page.locator('.mcp-panel').getByRole('button', { name: 'Sign in' }).click()
  const signedIn = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((r) => r.args[0] === 'login')
  check("a chat signs in to a server for its own account", await until(() => signedIn().length === 1) && signedIn()[0].home === homes.claude.work && signedIn()[0].args[1] === 'tickets', JSON.stringify(signedIn()))
  await page.locator('.mcp-panel').getByRole('button', { name: 'Close MCP servers' }).click()

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const modal = page.locator('.modal.settings')
  await modal.locator('.settings-nav').getByRole('button', { name: 'Agents', exact: true }).click()
  await modal.getByRole('button', { name: 'Show project tools' }).click()
  const tools = modal.locator('.project-tools')
  const claudeServers = tools.locator('.mcp-servers:not(.codex-mcp)')
  const codexServers = tools.locator('.codex-mcp')
  await codexServers.waitFor()
  const account = (vendor) => tools.locator(`#mcp-account-${vendor}`)
  const chosen = (vendor) => account(vendor).evaluate((select) => select.selectedOptions[0].textContent)
  check('each agent shows the account a new session in the folder would have', await chosen('claude') === 'Work' && await chosen('codex') === 'Default account', `${await chosen('claude')} ${await chosen('codex')}`)

  const names = (at) => at.locator('.mcp-name').allInnerTexts().then((all) => all.join())
  await claudeServers.getByRole('button', { name: 'Check servers' }).click()
  check("the servers listed are that account's", await until(async () => await names(claudeServers) === 'work-notes'), await names(claudeServers))
  await claudeServers.getByText('Add a server', { exact: true }).click()
  const says = (at) => at.locator('.mcp-add').innerText()
  check('before one is added, the account it goes to is said', (await says(claudeServers)).includes('Added to this account only: Work'), await says(claudeServers))
  await claudeServers.evaluate((el) => el.previousElementSibling.scrollIntoView({ block: 'start' }))
  await captureWindow(app, join(shots, 'mcp-accounts-claude.png'))
  await claudeServers.getByLabel('Available to').selectOption('project')
  check('one for everyone on the project is for every account, so none is said', !(await says(claudeServers)).includes('this account only'))
  await claudeServers.getByLabel('Available to').selectOption('user')
  await claudeServers.getByLabel('Name', { exact: true }).fill('calendar')
  await claudeServers.getByLabel('Command', { exact: true }).fill('npx')
  await claudeServers.getByRole('button', { name: 'Add server', exact: true }).click()
  check('it is added to that account, and to no other', await until(async () => await names(claudeServers) === 'work-notes,calendar') && read(claudeHeld('usual')).join() === 'usual-notes', `${await names(claudeServers)} ${read(claudeHeld('usual'))}`)

  await account('claude').selectOption({ label: 'Default account' })
  check('another account chosen, nothing of the one before is shown', await claudeServers.locator('.mcp-rows').count() === 0)
  await claudeServers.getByRole('button', { name: 'Check servers' }).click()
  check('and its own servers are', await until(async () => await names(claudeServers) === 'usual-notes'), await names(claudeServers))

  // Both agents show their usual account now.
  await account('claude').selectOption({ label: 'Work' })
  check('from the usual account to another, the list of the one before is gone', await claudeServers.count() === 1 && await codexServers.count() === 1, `${await claudeServers.count()} ${await codexServers.count()}`)
  await account('claude').selectOption({ label: 'Default account' })

  // A sign-in goes on in the browser for minutes: another account is looked at meanwhile.
  const hold = (which, name) => writeFileSync(join(homes.claude[which], name), '')
  const letGo = (which, name) => rmSync(join(homes.claude[which], name))
  const row = (name) => claudeServers.locator('.mcp-rows li').filter({ hasText: name })
  writeFileSync(claudeHeld('usual'), JSON.stringify(['usual-notes', 'tracker']))
  await claudeServers.getByRole('button', { name: 'Check servers' }).click()
  await row('tracker').getByRole('button', { name: 'Sign in' }).waitFor()
  hold('usual', 'login-waits')
  await row('tracker').getByRole('button', { name: 'Sign in' }).click()
  await claudeServers.getByText('Waiting for sign-in…').waitFor()
  await account('claude').selectOption({ label: 'Work' })
  check('with a sign-in waited for, another account shows nothing of it and can be looked at', await claudeServers.locator('.mcp-rows').count() === 0 && await claudeServers.getByRole('button', { name: 'Check servers' }).isEnabled())
  await account('claude').selectOption({ label: 'Default account' })
  check('back at the account, the sign-in is waited for still', await until(async () => await claudeServers.getByText('Waiting for sign-in…').isVisible(), 3000), await claudeServers.innerText())
  await account('claude').selectOption({ label: 'Work' })
  letGo('usual', 'login-waits')
  await until(() => readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)).slice(-2).map((r) => r.args[0]).join() === 'login,list')
  check('one done while another account is shown says nothing there', await claudeServers.locator('.mcp-rows').count() === 0)
  await account('claude').selectOption({ label: 'Default account' })
  check('and its own account shows what became of it', await until(async () => await claudeServers.locator('.mcp-rows li[data-state="connected"]').filter({ hasText: 'tracker' }).count() === 1, 5000), await claudeServers.innerText())

  // A list that comes late is of the account it was asked for.
  hold('usual', 'list-waits')
  await claudeServers.getByRole('button', { name: 'Check servers' }).click()
  await claudeServers.getByText('Checking…').waitFor()
  await account('claude').selectOption({ label: 'Work' })
  await claudeServers.getByRole('button', { name: 'Check servers' }).click()
  await until(async () => await names(claudeServers) === 'work-notes,calendar')
  letGo('usual', 'list-waits')
  check("another account's list that comes late does not take the place of the one shown", !(await until(async () => await names(claudeServers) !== 'work-notes,calendar', 2000)), await names(claudeServers))

  await account('codex').selectOption({ label: 'Work' })
  await codexServers.getByRole('button', { name: 'Show servers' }).click()
  check("Codex's servers are those of the account chosen", await until(async () => await names(codexServers) === 'work-docs'), await names(codexServers))
  await codexServers.getByText('Add a server', { exact: true }).click()
  check('and it says where one is added', (await says(codexServers)).includes('Added to this account only: Work'), await says(codexServers))
  await codexServers.getByLabel('Name', { exact: true }).fill('search')
  await codexServers.getByLabel('Command', { exact: true }).fill('npx')
  await codexServers.evaluate((el) => el.previousElementSibling.scrollIntoView({ block: 'start' }))
  await captureWindow(app, join(shots, 'mcp-accounts-codex.png'))
  await codexServers.getByRole('button', { name: 'Add server', exact: true }).click()
  check('where it then is', await until(() => 'search' in read(codexHeld('work')).user) && !('search' in read(codexHeld('usual')).user))
} catch (error) {
  failed++
  console.error(error)
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
