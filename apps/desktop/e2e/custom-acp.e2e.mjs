// End-to-end check of an agent of one's own run as a chat over the Agent Client Protocol (ACP): added
// in the settings with a chat command, it opens as a chat, shows only the models and modes the agent
// names, and says what the agent answers when it is not signed in. Drives a build of the app with
// Playwright, hidden like layout.e2e.mjs.
//
// The agent is a small stand-in (written below) that speaks ACP. With OYAKATA_REAL_ACP set to an ACP
// command line (`opencode acp`, on a runner where OpenCode is installed and needs no sign-in for its
// free models), the chat runs that agent instead, and only one message and its reply are checked.
//
//   pnpm build && pnpm e2e custom-acp

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const real = process.env.OYAKATA_REAL_ACP?.trim()
const sentLog = join(userData, 'sent.log')
const signedOut = join(userData, 'signed-out')
const fake = join(userData, 'fake-talker.mjs')
writeFileSync(
  fake,
  `import { appendFileSync, existsSync } from 'node:fs'
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
const sessionId = 'talk-1'
const update = (u) => out({ method: 'session/update', params: { sessionId, update: u } })
const configOptions = [
  { id: 'model', name: 'Model', type: 'select', currentValue: 'talk-small', options: [{ value: 'talk-small', name: 'Talk small' }, { value: 'talk-large', name: 'Talk large' }] },
]
let rest = ''
process.stdin.setEncoding('utf8').on('data', async (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    appendFileSync(${JSON.stringify(sentLog)}, JSON.stringify(m) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentInfo: { name: 'Talker', version: '0.1.0' }, agentCapabilities: {}, authMethods: [{ id: 'talker-login', name: 'Log in with Talker' }] } })
    else if (m.method === 'session/new' && existsSync(${JSON.stringify(signedOut)})) out({ id: m.id, error: { code: -32000, message: 'Run talker login first' } })
    else if (m.method === 'session/new') {
      out({ id: m.id, result: { sessionId, configOptions } })
      update({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'tidy', description: 'Tidy the notes' }] })
    } else if (m.method === 'session/set_config_option') {
      configOptions.find((o) => o.id === m.params.configId).currentValue = m.params.value
      out({ id: m.id, result: { configOptions } })
    } else if (m.method === 'session/prompt') {
      const text = m.params.prompt.filter((p) => p.type === 'text').slice(0, 1).map((p) => p.text).join('')
      await new Promise((r) => setTimeout(r, 150))
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Talker heard: ' + text } })
      out({ id: m.id, result: { stopReason: 'end_turn' } })
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`,
)
const chatCommand = real ?? `node '${fake}'`

const writeState = (customAgents, commands, more = {}) =>
  writeFileSync(
    join(userData, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions: [{ id: 's_talk', vendor: 'custom-talker', cwd: work, title: 'Talker chat', createdAt: 1, view: 'chat', chatOnly: true }],
      workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_talk' } }],
      activeWorkbenchId: 'wb_main',
      settings: { customAgents, ...(commands ? { commands } : {}), ...more },
    }),
  )

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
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
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}
const sent = () => (existsSync(sentLog) ? readFileSync(sentLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
// A folder on the app's PATH where a chat program is put while the app runs, as if installed then.
const binDir = join(userData, 'bin')
mkdirSync(binDir, { recursive: true })
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
const installChat = (name) => {
  if (process.platform === 'win32') writeFileSync(join(binDir, name + '.cmd'), '@echo off\r\n')
  else {
    writeFileSync(join(binDir, name), '#!/bin/sh\n')
    chmodSync(join(binDir, name), 0o755)
  }
}
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, [pathKey]: binDir + delimiter + (process.env[pathKey] ?? ''), OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })

// Added with a terminal command only, as before: the chat command is set in its row of the settings.
writeState([{ id: 'custom-talker', label: 'Talker', command: 'node --version' }])
let app = await launch()
try {
  let page = await app.firstWindow()
  await page.waitForSelector('.sidebar', { timeout: 40000 })
  if (!real) {
    await page.getByRole('button', { name: 'Settings' }).click()
    const modal = page.locator('.modal.settings')
    await modal.waitFor()
    await modal.locator('.settings-nav button', { hasText: 'Agents' }).click()
    const fold = modal.locator('details.other-agents')
    await fold.locator('summary[data-setting="other-agents"]').click()
    const row = fold.locator('.agent-row', { hasText: 'Talker' })
    const field = row.getByLabel('Chat command (ACP, beta)')
    check('an agent of one’s own has a chat command to fill in', await field.isVisible())
    await field.fill(chatCommand)
    await field.press('Enter')
    check('which is kept with it', await until(() => saved().settings?.customAgents?.[0]?.acp === chatCommand), JSON.stringify(saved().settings?.customAgents))
    await captureWindow(app, join(shotsDir, 'custom-acp-1-settings.png'))
    await page.keyboard.press('Escape')
  }
  await app.close()

  // With it, the session opens as a chat.
  writeState([{ id: 'custom-talker', label: 'Talker', command: 'node --version', acp: chatCommand }])
  app = await launch()
  page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40000 })
  check('it opens as a chat, with no terminal', (await page.locator('.pane .xterm:visible').count()) === 0)
  const box = page.locator('.composer textarea')
  const list = page.locator('.chat-list')
  if (real) {
    await box.fill('Reply with exactly one word: pong')
    await box.press('Enter')
    check('the real agent replies', await until(async () => /pong/i.test((await list.innerText()).split('Reply with exactly one word: pong').pop() ?? ''), 180000), (await list.innerText()).slice(-400))
    await captureWindow(app, join(shotsDir, 'custom-acp-real.png'))
  } else {
    check('it says hello and opens a session in the session’s folder', await until(() => sent().some((m) => m.method === 'session/new' && m.params.cwd === work)))
    check('the model the agent names is offered', await until(async () => (await page.getByRole('button', { name: 'Talk small', exact: true }).count()) === 1))
    await page.getByRole('button', { name: 'Talk small', exact: true }).click()
    await page.getByText('Talk large', { exact: true }).click()
    check('and choosing another tells the agent', await until(() => sent().some((m) => m.method === 'session/set_config_option' && m.params.value === 'talk-large')))
    await box.fill('/')
    const commandList = page.getByRole('listbox', { name: 'Commands and skills' })
    check('the commands it names are listed', await until(async () => (await commandList.innerText()).includes('/tidy')))
    await box.fill('hello there')
    await box.press('Enter')
    check('a message gets its reply', await until(async () => (await list.innerText()).includes('Talker heard: hello there')), JSON.stringify(sent().filter((m) => m.method === 'session/prompt')) + ' CHAT=' + (await page.locator('.chat').first().innerText().catch(() => '')).slice(-300))
    // No mode of the app's own is sent: it keeps its own approval policy.
    check('no mode is set on it', !sent().some((m) => m.method === 'session/set_mode'))
    await captureWindow(app, join(shotsDir, 'custom-acp-2-chat.png'))
    await app.close()

    // Not signed in: its own words.
    writeFileSync(signedOut, '')
    app = await launch()
    page = await app.firstWindow()
    check('not signed in, it says what the agent answered', await until(async () =>
      (await page.locator('.composer-error').innerText({ timeout: 1000 })).includes('Run talker login first'), 40000))
    rmSync(signedOut)
    await app.close()

    // Without its chat command, it is a terminal agent again.
    writeState([{ id: 'custom-talker', label: 'Talker', command: 'node --version' }])
    app = await launch()
    page = await app.firstWindow()
    await page.waitForSelector('.sidebar', { timeout: 40000 })
    await page.waitForTimeout(3000)
    check('without it, the session is not a chat', !saved().sessions.find((s) => s.id === 's_talk')?.chatOnly, JSON.stringify(saved().sessions))

    // Removed from the settings: its session does not start, and no plain shell stands in for it.
    await app.close()
    writeState([])
    app = await launch()
    page = await app.firstWindow()
    await page.waitForSelector('.sidebar', { timeout: 40000 })
    const written = () => page.locator('.pane .xterm-rows').first().innerText({ timeout: 1000 }).catch(() => '')
    check('a session of a removed agent says why it does not start', await until(async () => (await written()).includes('no longer in Settings'), 40000), await written())
    await captureWindow(app, join(shotsDir, 'custom-acp-removed.png'))

    // Each start button looks for the program it starts: the terminal's, or the chat command's.
    // The last starts in the terminal by default: only the chat's program, the other way, is missing.
    for (const [terminal, chat, chatHere, startsIn] of [['oyakata-missing-terminal', chatCommand, true], ['node --version', 'oyakata-missing-chat acp', false], ['node --version', 'oyakata-missing-chat2 acp', false, 'terminal']]) {
      await app.close()
      // Set as its command in the settings: a test run does not look for an agent's own command.
      writeState([{ id: 'custom-talker', label: 'Talker', command: 'talker', acp: chat }], { 'custom-talker': terminal }, startsIn ? { sessionViews: { 'custom-talker': startsIn } } : {})
      app = await launch()
      page = await app.firstWindow()
      await page.waitForSelector('.sidebar', { timeout: 40000 })
      await page.getByRole('button', { name: 'New session', exact: true }).click()
      const draft = page.locator('.new-page')
      await draft.waitFor()
      const talker = draft.getByRole('radiogroup', { name: 'Agent' }).getByRole('radio', { name: /Talker/ })
      check(`offered when its ${chatHere ? 'chat' : 'terminal'} program is here`, await talker.waitFor({ timeout: 20000 }).then(() => true, () => false))
      check('its chat is marked as in beta', await talker.getByText('Chat in beta', { exact: true }).isVisible().catch(() => false))
      await talker.click()
      await draft.locator('[aria-label="Folder"] .pick-item').first().click()
      const chatButton = draft.getByRole('button', { name: /Start chat/ })
      const terminalButton = draft.getByRole('button', { name: /Start in the terminal/ })
      const enabled = async (b) => b.isEnabled({ timeout: 3000 }).catch(() => false)
      check(`a chat can start ${chatHere ? 'with only its chat program here' : 'only once its chat program is here'}`, await until(async () => (await enabled(chatButton)) === chatHere, 20000))
      check(`a terminal can start ${chatHere ? 'only once its terminal program is here' : 'with only its terminal program here'}`, await until(async () => (await enabled(terminalButton)) === !chatHere, 20000))
      await captureWindow(app, join(shotsDir, `custom-acp-3-start-${chatHere ? 'chat' : 'terminal'}${startsIn ? '-default' : ''}.png`))
      if (!chatHere) {
        // Installed while the page is open: checking again finds the chat's own program.
        installChat(chat.split(' ')[0])
        const again = draft.getByRole('button', { name: 'Check again' }).first()
        check(`it can be checked again${startsIn ? ' when it starts in the terminal' : ''}`, await again.waitFor({ timeout: 10000 }).then(() => true, () => false))
        await again.click({ timeout: 5000 }).catch(() => {})
        check('checking again finds the chat program once it is installed', await until(async () => await enabled(chatButton), 20000))
      }
    }
  }
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
