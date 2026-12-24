// End-to-end check of the other well-known agents: those found here are offered on the New
// session page beside the agents known well, the rest folded under "Other agents"; one started
// runs in a terminal and is given the first message. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. GitHub Copilot's command is set to a stand-in run with node,
// so it is found; Muse Code and Aider are given names nothing answers to, so they are not (a program
// under its own default name is not looked up in a test run).

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'work')
mkdirSync(work)
// A folder on the PATH the app starts with, empty at first: a program put there later is one "installed since".
const bin = join(userData, 'bin')
mkdirSync(bin)
// A stand-in for GitHub Copilot: it says it is ready, and repeats what it is given. It reads as a
// plain program does, not in raw mode, so on Linux and macOS the terminal hands it Enter as \n.
const fake = join(userData, 'fake-copilot.mjs')
writeFileSync(
  fake,
  "process.stdout.write('copilot stand-in ready, greeting=' + process.env.GREETING + ', hook=' + (process.env.OYAKATA_HOOK_URL === 'nope' ? 'replaced' : 'kept') + '\\r\\n> ')\nprocess.stdin.setEncoding('utf8')\nlet typed = ''\nprocess.stdin.on('data', (d) => { typed += d; if (/[\\r\\n]/.test(typed)) { process.stdout.write('\\r\\ngot: ' + typed.replace(/\\x1b\\[20[01]~/g, '').trim() + '\\r\\n> '); typed = '' } })\n",
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_one', vendor: 'shell', cwd: work, title: 'One', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_one' } }],
    activeWorkbenchId: 'wb',
    // A variable of its own, and one of the app's that it may not replace.
    settings: { commands: { copilot: `node "${fake}"`, muse: 'oyakata-muse-standin', aider: 'oyakata-aider-standin', gemini: 'oyakata-gemini-standin' }, agentEnv: { copilot: 'GREETING=hello-from-settings\nOYAKATA_HOOK_URL=nope' } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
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

try {
  await page.waitForSelector('.pane .xterm')
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  const agents = draft.getByRole('radiogroup', { name: 'Agent' })
  const copilot = agents.getByRole('radio', { name: /GitHub Copilot/ })
  check('an agent found here is offered with the others', await copilot.waitFor({ timeout: 20000 }).then(() => true, () => false))
  check('Copilot says its chat is in beta in the agent picker', await copilot.getByText('Chat in beta', { exact: true }).isVisible())
  const names = await agents.locator('.pi-label').allTextContents()
  check('after the agents known well, before Shell', names.indexOf('GitHub Copilot') > names.indexOf('Antigravity') && names.indexOf('GitHub Copilot') < names.indexOf('Shell'), names.join(','))
  const others = draft.locator('details.other-agents')
  check('the rest are folded under Other agents', (await others.locator('summary').textContent()) === 'Other agents' && !(await others.locator('li').first().isVisible()))
  await others.locator('summary').click()
  const muse = others.locator('li', { hasText: 'Muse Code' })
  check('each saying it is not installed', (await muse.count()) === 1 && (await muse.textContent()).includes('Not installed'))
  check('and not offered to start', (await others.getByRole('radio').count()) === 0 && (await agents.getByRole('radio', { name: /Muse Code/ }).count()) === 0)
  await shot('agents-1-new-session.png')

  // A row under Other agents can be chosen: it says the program is not installed here, and once it is, Check again finds it.
  await muse.getByRole('button').click()
  const next = draft.locator('.agent-next')
  check('choosing one says it is not installed here', await next.getByText('Muse Code is not installed here.').waitFor({ timeout: 20000 }).then(() => true, () => false))
  check('and offers to look again', await next.getByRole('button', { name: 'Check again' }).isVisible())
  writeFileSync(join(bin, 'oyakata-muse-standin.cmd'), '@echo off\r\n')
  writeFileSync(join(bin, 'oyakata-muse-standin'), '#!/bin/sh\n', { mode: 0o755 })
  await next.getByRole('button', { name: 'Check again' }).click()
  check('installed since, it is found at once, not left as not installed', await agents.getByRole('radio', { name: /Muse Code/ }).waitFor({ timeout: 20000 }).then(() => true, () => false))
  check('with no note that it is missing', await next.getByText('is not installed here.').waitFor({ state: 'detached', timeout: 20000 }).then(() => true, () => false))
  await shot('agents-1b-other-agent-chosen.png')
  // One with an official install line and guide: choosing it offers both (the button only types the command).
  const aider = others.locator('li', { hasText: 'Aider' })
  if (!(await aider.isVisible())) await others.locator('summary').click()
  await aider.getByRole('button').click()
  check('an agent with an official install line offers Install and its Setup guide', await next.getByRole('button', { name: 'Install' }).waitFor({ timeout: 20000 }).then(() => true, () => false) && (await next.getByRole('link', { name: 'Setup guide' }).isVisible()))
  // Installed in a terminal meanwhile: coming back to the window clears the note, with no click on Check again.
  writeFileSync(join(bin, 'oyakata-aider-standin.cmd'), '@echo off\r\n')
  writeFileSync(join(bin, 'oyakata-aider-standin'), '#!/bin/sh\n', { mode: 0o755 })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  check('coming back to the window finds it installed since, the choice kept', await next.getByText('is not installed here.').waitFor({ state: 'detached', timeout: 20000 }).then(() => true, () => false) && (await agents.getByRole('radio', { name: /Aider/, checked: true }).count()) === 1)
  await copilot.click()

  // Started, it runs in a terminal and is given the first message.
  await copilot.click()
  await draft.locator('[aria-label="Folder"] .pick-item').first().click()
  await draft.getByRole('textbox').first().fill('hello copilot')
  check('Copilot offers chat alongside the terminal', await draft.getByRole('button', { name: /Start chat/ }).isVisible())
  await draft.getByRole('button', { name: /Start in the terminal/ }).click()
  const rows = () => page.evaluate(() => [...document.querySelectorAll('.pane .xterm-rows > div')].map((d) => d.textContent.trim()).filter(Boolean).join('\n'))
  let screen = ''
  for (let i = 0; i < 40 && !screen.includes('got: hello copilot'); i++) {
    await page.waitForTimeout(500)
    screen = await rows()
  }
  check('started, it runs in a terminal', screen.includes('copilot stand-in ready'), screen.slice(-200))
  check('with the variables set for it, but not over the app’s own', screen.includes('greeting=hello-from-settings, hook=kept'), screen.slice(-200))
  check('and is given the first message', screen.includes('got: hello copilot'), screen.slice(-200))

  // Settings: the command each starts with, and whether it is found, folded under Other agents.
  await page.getByRole('button', { name: 'Settings' }).click()
  const modal = page.locator('.modal.settings')
  await modal.waitFor()
  await modal.locator('.settings-nav button', { hasText: 'Agents' }).click()
  const fold = modal.locator('details.other-agents')
  await fold.locator('> summary').click()
  const row = (name) => fold.locator('.agent-row', { hasText: name })
  check('settings list the other agents, each with its command', (await row('GitHub Copilot').locator('input:not([type=checkbox])').inputValue()).includes('fake-copilot'))
  check('saying which are found', await row('GitHub Copilot').getByText('Found').waitFor({ timeout: 20000 }).then(() => true, () => false))
  check('and which are not', (await fold.locator('[data-setting="agent-pi"]').textContent()).includes('Not installed'))
  const env = row('GitHub Copilot').locator('details.agent-env')
  check('its variables are shown, unfolded once set', (await env.getAttribute('open')) !== null && (await env.locator('textarea').inputValue()).startsWith('GREETING=hello-from-settings'))
  check('an agent with none keeps them folded', (await fold.locator('[data-setting="agent-pi"]').locator('details.agent-env').getAttribute('open')) === null)
  await shot('agents-2-settings.png')

  // The lines of a .env file, pasted: they become the lines the box takes, and what is not used is said.
  const envBox = env.getByRole('textbox')
  const said = () => env.getByRole('status').innerText()
  check('a saved line that is not used is said when the settings open', /OYAKATA_ are for the app: line 2/.test(await said()), await said())
  await envBox.focus()
  await envBox.selectText()
  const file = '# from .env\nexport GREETING="hello again" # words\nCERT="first\nsecond"\nMY-NAME=x\n'
  await envBox.evaluate((box, text) => {
    const data = new DataTransfer()
    data.setData('text/plain', text)
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, file)
  check('a .env file pasted goes in as plain lines, without what a line cannot hold', (await envBox.inputValue()) === '# from .env\nGREETING=hello again\nMY-NAME=x\n', JSON.stringify(await envBox.inputValue()))
  check('and the value left out is named', /on one line.*: CERT/.test(await said()), await said())
  await envBox.blur()
  check('a line that is no variable is said once the box is left', /not a usable NAME=value: line 3/.test(await said()), await said())
  await env.scrollIntoViewIfNeeded()
  await shot('agents-env-pasted.png')
  const savedEnv = async () => {
    for (let i = 0; i < 40; i++) {
      if (JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).settings.agentEnv?.copilot === '# from .env\nGREETING=hello again\nMY-NAME=x') return true
      await page.waitForTimeout(250)
    }
    return false
  }
  check('and it is saved', await savedEnv())
  // Typed by hand, a value is taken as it is.
  await envBox.fill('GREETING="kept"')
  await envBox.blur()
  check('typed quotes stay part of the value', (await envBox.inputValue()) === 'GREETING="kept"' && (await said()) === '')

  // An agent of one's own: a name and a command (the stand-in again), found like the others.
  const add = fold.locator('.agent-add')
  const standIn = await row('GitHub Copilot').locator('input:not([type=checkbox])').inputValue()
  check('a form adds one of one’s own', (await add.count()) === 1 && (await add.getByRole('button').isDisabled()))
  await add.getByLabel('Name').fill('Mine')
  await add.getByLabel('Command').fill(standIn)
  await add.getByRole('button').click()
  check('it is listed with its command and found', (await row('Mine').locator('.setting-control input').inputValue()) === '' && (await row('Mine').getByText('Found').waitFor({ timeout: 20000 }).then(() => true, () => false)))
  await row('Mine').getByRole('button', { name: 'Remove' }).click()
  check('and removed again', (await row('Mine').count()) === 0)
  await page.keyboard.press('Escape')
  await modal.waitFor({ state: 'detached' })

  // One installed with npm, where there is no Node.js: said instead of a button that could only fail.
  const withNpm = (process.env.PATH ?? '').split(delimiter).filter((dir) => ['npm', 'npm.cmd', 'npm.exe'].some((name) => existsSync(join(dir, name))))
  await app.evaluate((_electron, [drop, separator]) => { process.env.PATH = process.env.PATH.split(separator).filter((dir) => !drop.includes(dir)).join(separator) }, [withNpm, delimiter])
  await page.getByRole('button', { name: 'New session', exact: true }).first().click()
  const gemini = others.locator('li', { hasText: 'Gemini CLI' })
  if (!(await gemini.isVisible())) await others.locator('summary').click()
  await gemini.getByRole('button').click()
  check('an agent installed with npm says it needs Node.js where there is none', await next.getByText('Installing it needs Node.js.').waitFor({ timeout: 20000 }).then(() => true, () => false)
    && (await next.getByRole('link', { name: 'Get Node.js' }).getAttribute('href')) === 'https://nodejs.org/en/download' && (await next.getByRole('button', { name: 'Install' }).count()) === 0, await next.innerText())
  await shot('agents-1c-needs-node.png')
  writeFileSync(join(bin, 'npm.cmd'), '@echo off\r\n')
  writeFileSync(join(bin, 'npm'), '#!/bin/sh\n', { mode: 0o755 })
  await next.getByRole('button', { name: 'Check again' }).click()
  check('and has Install once Node.js is there', await next.getByRole('button', { name: 'Install' }).waitFor({ timeout: 20000 }).then(() => true, () => false), await next.innerText())
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
