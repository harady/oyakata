// End-to-end check of one first message sent to several agents from the New session page: a chat for
// each in a worktree of its own, side by side, made one after the other. The folder is asked about
// once for all of them, and one that cannot start says why on its own page and keeps the message
// while the others go on. Drives a build of the app with Playwright, hidden like layout.e2e.mjs.
//
//   pnpm build && pnpm e2e same-message
//
// The agents are small stand-ins that speak ACP and write down what they are sent.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
// As git gives it: the Mac's temporary folder is reached through a link.
const userData = realpathSync(tempFolder())
const repo = join(userData, 'shop')
const plain = join(userData, 'plain')
mkdirSync(repo)
mkdirSync(plain)
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, encoding: 'utf8', windowsHide: true })

const sentLog = join(userData, 'sent.log')
const setupLog = join(userData, 'setup.log')
// While this file is there, a setup command does not end.
const holdSetup = join(userData, 'hold-setup')
writeFileSync(holdSetup, '')
const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean) : [])

git('init', '-q', '-b', 'main')
writeFileSync(join(repo, 'setup.mjs'), `import { appendFileSync, existsSync } from 'node:fs'
appendFileSync(${JSON.stringify(setupLog)}, 'start ' + process.env.OYAKATA_WORKTREE_NAME + '\\n')
while (existsSync(${JSON.stringify(holdSetup)})) await new Promise((r) => setTimeout(r, 100))
await new Promise((r) => setTimeout(r, 700))
appendFileSync(${JSON.stringify(setupLog)}, 'end ' + process.env.OYAKATA_WORKTREE_NAME + '\\n')
`)
git('add', '.')
git('commit', '-q', '-m', 'First')
// The name the second worktree would get is taken, so that one cannot be made.
const taken = 'worktree-more-2'
git('branch', taken, 'main')

const agent = join(userData, 'agent.mjs')
writeFileSync(agent, `import { appendFileSync } from 'node:fs'
const name = process.argv[2]
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentInfo: { name, version: '0.1.0' }, agentCapabilities: {}, authMethods: [] } })
    else if (m.method === 'session/new') out({ id: m.id, result: { sessionId: name } })
    else if (m.method === 'session/prompt') {
      const text = m.params.prompt.filter((p) => p.type === 'text').map((p) => p.text).join('')
      appendFileSync(${JSON.stringify(sentLog)}, JSON.stringify({ name, cwd: process.cwd(), text }) + '\\n')
      out({ method: 'session/update', params: { sessionId: name, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: name + ' is on it' } } } })
      out({ id: m.id, result: { stopReason: 'end_turn' } })
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`)
const names = ['Ash', 'Birch', 'Cedar', 'Dogwood', 'Elm', 'Fir', 'Gorse']
const stateFile = join(userData, 'state.json')
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_shop', vendor: 'shell', cwd: repo, title: 'In the shop', createdAt: 1 },
    { id: 's_plain', vendor: 'shell', cwd: plain, title: 'In a plain folder', createdAt: 2 },
  ],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_shop' } }],
  activeWorkbenchId: 'wb',
  settings: {
    defaultVendor: 'custom-ash',
    customAgents: names.map((label) => ({ id: `custom-${label.toLowerCase()}`, label, command: 'node --version', acp: `node '${agent}' ${label}` })),
    worktreeSetups: { any: { folder: repo, command: 'node setup.mjs', wait: true } },
  },
}))
const saved = () => JSON.parse(readFileSync(stateFile, 'utf8'))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}

// This check answers the question about the folder itself: the blanket answer other checks give is taken away.
const env = { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' }
delete env.OYAKATA_TRUST_ALL_FOLDERS
const app = await electron.launch({ executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir], env })
try {
  const page = await app.firstWindow()
  await page.locator('.sidebar').waitFor({ timeout: 40_000 })
  const newPage = page.locator('.new-page')
  const open = async (project) => {
    await page.locator('.sidebar .project-head', { hasText: project }).hover()
    await page.getByRole('button', { name: `New session in ${project}`, exact: true }).click()
    await newPage.waitFor()
  }
  const row = (name) => newPage.getByRole('radio', { name: new RegExp(`^${name}`) })
  const add = (name) => newPage.getByRole('button', { name: `Also send to ${name}`, exact: true })
  const start = newPage.locator('.start')
  const message = 'Add a “Show more” button to the orders page'

  // Where each cannot have a worktree of its own, it is not offered.
  await open('plain')
  await row('Birch').waitFor({ timeout: 40_000 })
  await page.waitForTimeout(1500)
  check('in a folder without Git no other agent can be added', (await newPage.locator('.also-toggle').count()) === 0)

  await open('shop')
  // Beside those of the computer it runs on.
  check('in a repository each other agent can be', await until(async () => (await Promise.all(names.slice(1).map((name) => add(name).count()))).every((n) => n === 1)) && (await add('Ash').count()) === 0, await newPage.innerText())
  check('and it shows on its row only under the pointer', await add('Birch').evaluate((e) => getComputedStyle(e).opacity) === '0')
  await row('Birch').hover()
  check('there it does', await until(async () => await add('Birch').evaluate((e) => getComputedStyle(e).opacity) === '1'))
  await captureWindow(app, join(shotsDir, 'same-message-1-offer.png'))

  // Adding, up to six; leaving out; another agent chosen instead.
  for (const name of names.slice(1, 6)) await add(name).click()
  check('six is the most at once', await add('Gorse').isDisabled() && (await start.innerText()).startsWith('Start 6 chats'), await start.innerText())
  for (const name of ['Dogwood', 'Elm', 'Fir']) await add(name).click()
  check('one pressed again is left out', (await start.innerText()).startsWith('Start 3 chats') && await add('Gorse').isEnabled(), await start.innerText())
  check('it says what they get, and that each has a worktree', (await newPage.locator('.composer-note').allInnerTexts()).some((t) => t.startsWith('Sends the same message to 3 agents.')), (await newPage.innerText()))
  check('starting in the terminal is not offered then', (await newPage.locator('.new-alternate').count()) === 0)
  await row('Cedar').click()
  check('another agent chosen is that one alone', await until(async () => (await start.innerText()).startsWith('Start chat')) && await row('Cedar').isChecked(), await start.innerText())
  await row('Ash').click()
  await add('Birch').click()
  await add('Cedar').click()

  // They are still chosen after a look at another tab.
  const box = newPage.getByRole('textbox', { name: /Ash/ })
  await box.fill(message)
  await page.locator('.sidebar .session', { hasText: 'In the shop' }).click()
  await newPage.waitFor({ state: 'hidden' })
  await page.getByRole('tab', { name: /New session/ }).last().click()
  check('they are still chosen after a look at another tab', await until(async () => (await start.innerText()).startsWith('Start 3 chats')), await start.innerText().catch(() => 'no page'))

  await newPage.locator('.worktree-chip').click()
  await page.getByRole('menu', { name: 'Worktree', exact: true }).getByRole('textbox', { name: 'Worktree name' }).fill('More')
  await page.keyboard.press('Escape')
  await captureWindow(app, join(shotsDir, 'same-message-2-chosen.png'))

  // Whether the folder is trusted is asked before anything starts, once.
  await start.click()
  const card = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  await card.waitFor({ timeout: 20_000 })
  await page.waitForTimeout(800)
  check('nothing starts while it asks', saved().workbenches.length === 1 && lines(setupLog).length === 0 && (await box.inputValue()) === message)
  await card.getByRole('button', { name: 'Trust this folder' }).click()

  // The first is being set up; the others wait for it.
  check('the first one is set up', await until(() => lines(setupLog).length === 1, 40_000), lines(setupLog).join())
  await page.waitForTimeout(1500)
  check('the others wait for it', (await page.getByText('starts once the one before it is ready.').count()) === 2 && lines(setupLog).length === 1 && git('worktree', 'list').trim().split('\n').length === 2, git('worktree', 'list'))
  check('all three are side by side on a workbench named for the message', (await page.locator('.pane').count()) === 3 && await until(() => saved().workbenches.length === 2 && message.startsWith(saved().workbenches[1].name.replace(/…$/, ''))), JSON.stringify(saved().workbenches.map((w) => w.name)))
  check('the terminal of the setup command came along', (await page.getByRole('tab', { name: /^Setup:/ }).count()) === 1 && await until(() => saved().workbenches[0].layout.kind === 'pane'), JSON.stringify(saved().workbenches))
  await captureWindow(app, join(shotsDir, 'same-message-3-waiting.png'))
  rmSync(holdSetup)

  // The second cannot have its worktree; the third goes on.
  const got = () => lines(sentLog).map((l) => JSON.parse(l))
  check('the other two get the message', await until(() => got().length === 2, 60_000), JSON.stringify(got()))
  check('word for word, each in a worktree of its own', got().every((g) => g.text.includes(message) && g.cwd !== repo) && new Set(got().map((g) => g.cwd)).size === 2 && got().map((g) => g.name).join() === 'Ash,Cedar', JSON.stringify(got()))
  check('the worktrees were set up one after the other', lines(setupLog).map((l) => l.split(' ')[0]).join() === 'start,end,start,end', lines(setupLog).join())
  check('the folder was asked about once', (await card.count()) === 0)
  const alert = newPage.getByRole('alert')
  check('the one that could not start says why on its page', (await newPage.count()) === 1 && /more-2 is taken/i.test(await alert.innerText()) && await row('Birch').isChecked(), await newPage.innerText().catch(() => 'no page'))
  const left = newPage.getByRole('textbox', { name: /Birch/ })
  check('and keeps the message', (await left.inputValue()) === message)
  await captureWindow(app, join(shotsDir, 'same-message-4-one-failed.png'))
  git('branch', '-D', taken)
  await newPage.getByRole('button', { name: 'Retry', exact: true }).click()
  check('Retry starts that one alone, in its place', await until(() => got().length === 3 && got()[2].name === 'Birch', 60_000) && got()[2].text.includes(message) && (await page.locator('.pane').count()) === 3 && saved().workbenches.length === 2, JSON.stringify(got()))
  await captureWindow(app, join(shotsDir, 'same-message-5-all.png'))

  // The first of them failing: it too stays with its reason, and Retry does not start the others again.
  await page.locator('.sidebar .session', { hasText: 'In the shop' }).click()
  git('branch', 'worktree-again', 'main')
  await open('shop')
  await add('Birch').click()
  await newPage.getByRole('textbox', { name: /Ash/ }).fill('Once more')
  await newPage.locator('.worktree-chip').click()
  await page.getByRole('menu', { name: 'Worktree', exact: true }).getByRole('textbox', { name: 'Worktree name' }).fill('Again')
  await page.keyboard.press('Escape')
  await start.click()
  check('with the first one failing, the other still starts', await until(() => got().length === 4 && got()[3].name === 'Birch', 60_000), JSON.stringify(got().slice(3)))
  check('and the first says why', /again is taken/i.test(await alert.innerText()) && (await start.innerText()).startsWith('Start chat'), await newPage.innerText().catch(() => 'no page'))
  git('branch', '-D', 'worktree-again')
  await newPage.getByRole('button', { name: 'Retry', exact: true }).click()
  await until(() => got().length === 5, 60_000)
  await page.waitForTimeout(1500)
  check('Retry starts the first alone', got().length === 5 && got()[4].name === 'Ash' && saved().workbenches.length === 3, JSON.stringify(got().slice(4)))
} catch (err) {
  failed++
  console.error(err)
  await captureWindow(app, join(shotsDir, 'same-message-error.png')).catch(() => {})
} finally {
  if (!(await closeApp(app, 'the worktrees'))) failed++
}
console.log(failed ? `${failed} failed` : 'ALL PASS')
process.exit(failed ? 1 : 0)
