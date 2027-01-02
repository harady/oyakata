// End-to-end check of bots: made from the New session page, a bot is listed in a group of its own
// above the workbenches, and opens its workbench with its conversation in the first pane, started
// in its own folder, where its role was written, and alone. The sessions it starts go in a pane
// beside its conversation and are listed under it, their tabs closed too; a conversation closed
// beside them comes back on their left. Its workbench and conversation are in no other list.
//
//   pnpm build && node e2e/bots.e2e.mjs
//
// No real agent is started: Claude Code's command is a stand-in that speaks its stream mode and,
// told "work", starts a session with `oyakata session new` as a bot would. Hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await test()) return true
  return false
}
const read = (file) => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

const data = tempFolder()
const work = join(data, 'work')
mkdirSync(work, { recursive: true })

/** Claude Code in its stream mode, as far as a chat needs; "work" starts a session as a bot would. */
writeFileSync(join(data, 'stand-in.mjs'), `import { appendFileSync, readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
appendFileSync(join(${JSON.stringify(data)}, process.env.OYAKATA_SESSION_ID + '.starts'), process.cwd() + '\\n')
// What its settings file for this session allows, one line a start.
const settingsAt = args.indexOf('--settings')
const permissions = settingsAt >= 0 ? JSON.parse(readFileSync(args[settingsAt + 1], 'utf8')).permissions ?? null : null
appendFileSync(join(${JSON.stringify(data)}, process.env.OYAKATA_SESSION_ID + '.permissions'), JSON.stringify(permissions) + '\\n')
const out = (o) => process.stdout.write(JSON.stringify({ session_id: 'stand-in', ...o }) + '\\n')
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
const reply = (text) => {
  out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + Date.now(), model: 'stand-in', role: 'assistant', content: [{ type: 'text', text }] } })
  out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type !== 'user') continue
    const text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    if (text !== 'work') {
      reply('Heard: ' + text)
      continue
    }
    const started = spawn('oyakata session new --agent claude --view chat --name Work --cwd "' + ${JSON.stringify(work)} + '"', { shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let said = ''
    started.stdout.on('data', (b) => { said += b })
    started.stderr.on('data', (b) => { said += b })
    started.on('close', () => {
      appendFileSync(join(${JSON.stringify(data)}, 'work.log'), said)
      reply('Started the work.')
    })
  }
})
`)

writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_plain', vendor: 'claude', title: 'Plain chat', view: 'chat', chatOnly: true, cwd: work, createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p_0', sessionId: 's_plain' }, { kind: 'pane', id: 'p_1', sessionId: null }] } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: 'oyakata-test-missing-codex', claude: `node "${join(data, 'stand-in.mjs')}"` } },
}))

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(data, 'claude-home'), [pathKey]: process.env[pathKey] ?? '' },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar-list', { timeout: 40_000 })
  const bots = page.locator('.side-section.bots')
  check('with no bot, the Bots group is there with a way to make one', (await bots.count()) === 1 && await bots.locator('.bots-new', { hasText: 'New bot' }).isVisible())

  // Made from the group's own line.
  check('with a session started, it says what a bot is and can be hidden', await bots.getByText('A session that keeps its role').isVisible() && await bots.getByRole('button', { name: 'Hide this group' }).isVisible())
  await bots.locator('.bots-new').click()
  const dialog = page.locator('dialog.create-bot')
  await dialog.waitFor()
  // A template fills in the name and the role, and picking none takes back what it wrote.
  await dialog.locator('.template-chip').click()
  await dialog.locator('.options-menu .mi-label', { hasText: 'Docs keeper' }).click()
  check('a template fills in the name and role', await until(async () => (await dialog.getByLabel('Name').inputValue()) === 'Docs keeper' && /documentation true/.test(await dialog.getByLabel('Role').inputValue())))
  await captureWindow(app, join(shotsDir, 'bots-template.png'))
  await dialog.locator('.template-chip').click()
  await dialog.locator('.options-menu .mi-label', { hasText: 'No template' }).click()
  check('choosing none takes back what the template wrote', await until(async () => (await dialog.getByLabel('Name').inputValue()) === '' && (await dialog.getByLabel('Role').inputValue()) === ''))
  await dialog.locator('footer button.primary').click()
  check('a bot needs a name', await until(async () => (await dialog.locator('[role="alert"]').innerText().catch(() => '')) === 'Give the bot a name.'))
  await dialog.getByLabel('Name').fill('News')
  check('and says so no longer once it has one', (await dialog.locator('[role="alert"]').count()) === 0)
  await dialog.getByLabel('Role').fill('Read the news every morning.')
  const picks = dialog.locator('.bot-picks .options-chip')
  check('its agent, model and permissions are picked from menus, as under a chat', (await dialog.locator('select').count()) === 0 && (await picks.count()) === 3, String(await picks.count()))
  await dialog.locator('.bot-picks .agent-chip').click()
  check('the agent menu offers Claude and Codex', await until(async () => (await dialog.locator('.options-menu .mi-label').allInnerTexts()).join() === 'Claude,Codex'))
  await page.keyboard.press('Escape')
  check('Escape closes the menu, not the dialog', await until(async () => (await dialog.locator('.options-menu').count()) === 0) && (await dialog.count()) === 1)
  await dialog.locator('.bot-picks .agent-chip').click()
  await dialog.locator('.options-menu .mi-label', { hasText: 'Codex' }).click()
  await dialog.locator('.agent-next').waitFor()
  check('a bot cannot start with a missing CLI', await dialog.locator('footer button.primary').isDisabled())
  await dialog.locator('.bot-picks .agent-chip').click()
  await dialog.locator('.options-menu .mi-label', { hasText: 'Claude' }).click()
  await dialog.locator('.bot-picks .permission-chip').click()
  const picked = dialog.locator('.options-menu .menu-item').nth(1)
  const pickedName = await picked.locator('.mi-label').innerText()
  await picked.click()
  check('a permission mode picked shows on its chip', await until(async () => (await dialog.locator('.bot-picks .permission-chip').innerText()) === pickedName), pickedName)
  await captureWindow(app, join(shotsDir, 'bots-create.png'))
  await dialog.locator('footer button.primary').click()
  check('the dialog closes once it is made', await until(async () => (await dialog.count()) === 0))

  const [bot] = await page.evaluate(() => window.oyakata.bots())
  check('the bot is kept', bot?.name === 'News', JSON.stringify(bot))
  check('with the permission mode picked', !!bot?.launch?.permission, JSON.stringify(bot?.launch))
  const mainColor = await page.locator('.side-section[aria-label="Workbenches"] .workbench', { hasText: 'Main' }).locator('.wb-dot').getAttribute('data-color')
  check('its colour is one no workbench has', !!bot && bot.color !== mainColor, `${bot?.color} beside ${mainColor}`)
  check('its role is written in its folder', /Read the news every morning\./.test(read(join(bot.folder, 'AGENTS.md'))) && read(join(bot.folder, 'CLAUDE.md')) === '@AGENTS.md\n@MEMORY.md\n')
  const row = bots.locator('button.workbench.bot', { hasText: 'News' })
  check('it is listed in the Bots group', await until(async () => (await row.count()) === 1))
  check('and its workbench is shown, its row the current one', await until(async () => (await row.getAttribute('aria-current')) === 'true'))
  const home = page.locator(`.pane .chat[data-session-id="${bot.homeSessionId}"]`)
  check('its conversation is in the first pane, as a chat', await until(async () => (await page.locator('.pane').first().locator(`.chat[data-session-id="${bot.homeSessionId}"]`).count()) === 1))
  check('and alone: no empty pane beside it', (await page.locator('.pane').count()) === 1, String(await page.locator('.pane').count()))
  const shownFolder = () => page.locator('.pane').first().locator('.pane-foot .loc-folder').innerText().catch(() => '')
  check('its folder is shown by the bot\'s name', await until(async () => (await shownFolder()) === 'News'), await shownFolder())
  check('and starts in its own folder', await until(() => read(join(data, `${bot.homeSessionId}.starts`)).trim().toLowerCase() === bot.folder.toLowerCase()), read(join(data, `${bot.homeSessionId}.starts`)))
  /** What the last start of a session was allowed in its own settings file. */
  const permissionsOf = (id) => JSON.parse(read(join(data, `${id}.permissions`)).trim().split('\n').pop() || 'null')
  await until(() => read(join(data, `${bot.homeSessionId}.permissions`)).trim() !== '')
  const allowed = permissionsOf(bot.homeSessionId)
  check('its conversation runs its own oyakata commands without asking', ['Bash(oyakata item *)', 'PowerShell(oyakata item *)', 'Bash(oyakata session read *)'].every((rule) => allowed?.allow?.includes(rule)) && !allowed.allow.some((rule) => /session (new|send)/.test(rule)), JSON.stringify(allowed))
  check('and is given no other folder while it has none', !allowed?.additionalDirectories, JSON.stringify(allowed))
  const workbenchNames = () => page.locator('.side-section[aria-label="Workbenches"] .wb-name').allInnerTexts()
  check('its workbench is not among the workbenches', !(await workbenchNames()).includes('News'), JSON.stringify(await workbenchNames()))
  check('nor its conversation among the sessions', (await page.locator(`.side-section[aria-label="Sessions"] button.session[data-session-id="${bot.homeSessionId}"]`).count()) === 0)

  // What it starts goes beside its conversation, and under its row.
  const box = home.locator('.composer textarea')
  await box.fill('work')
  await box.press('Enter')
  const workTab = page.locator('.pane').nth(1).locator('.tab', { hasText: 'Work' })
  check('a session it starts opens in the pane beside its conversation', await until(async () => (await workTab.count()) === 1, 30_000), read(join(data, 'work.log')))
  check('its conversation stays in the first pane', (await page.locator('.pane').first().locator(`.chat[data-session-id="${bot.homeSessionId}"]`).count()) === 1)
  check('and is listed under the bot', await until(async () => (await bots.locator('.wb-sessions .s-title', { hasText: 'Work' }).count()) === 1))
  check('and with its project, as any session', await until(async () => (await page.locator('.side-section[aria-label="Sessions"] .s-title', { hasText: 'Work' }).count()) >= 1))
  await captureWindow(app, join(shotsDir, 'bots-sidebar.png'))

  // Its work stays under it with its tab closed, and picked there comes back beside its conversation.
  const underRow = bots.locator('.wb-sessions button.session', { hasText: 'Work' })
  await workTab.hover()
  await workTab.getByRole('button', { name: 'Close tab Work' }).click()
  check('the tab of its work can be closed', await until(async () => (await workTab.count()) === 0))
  check('and the work is still listed under it', (await underRow.count()) === 1)
  await underRow.click()
  check('picked there, it is shown beside the conversation again', await until(async () => (await workTab.count()) === 1))
  check('which stays in the first pane, in front', (await page.locator('.pane').first().locator(`.chat[data-session-id="${bot.homeSessionId}"]`).count()) === 1)

  // Its conversation closed beside its work comes back on the left of it.
  const homeTab = page.locator('.pane').first().locator('.tab', { hasText: 'News' })
  await homeTab.hover()
  await homeTab.getByRole('button', { name: 'Close tab News' }).click()
  check('its conversation can be closed', await until(async () => (await home.count()) === 0 && (await page.locator('.pane').count()) === 1))
  await row.click()
  check('opened again, its conversation is on the left and its work beside it', await until(async () =>
    (await page.locator('.pane').count()) === 2 && (await page.locator('.pane').first().locator(`.chat[data-session-id="${bot.homeSessionId}"]`).count()) === 1 && (await workTab.count()) === 1))

  // Folded, the Workbenches heading does not name the bot's workbench; the Bots heading does.
  await page.locator('.side-section[aria-label="Workbenches"] .section-toggle').click()
  check('the folded Workbenches heading leaves the bot out', await until(async () => (await page.locator('.side-section[aria-label="Workbenches"] .section-current').count()) === 0))
  await bots.locator('.section-toggle').click()
  check('and the folded Bots heading names it', await until(async () => (await bots.locator('.section-current').innerText().catch(() => '')) === 'News'))
  await bots.locator('.section-toggle').click()
  await page.locator('.side-section[aria-label="Workbenches"] .section-toggle').click()

  // Its settings: how much it may wake by itself.
  await row.click({ button: 'right' })
  await page.locator('.options-menu.tab-menu').getByRole('menuitem', { name: 'Bot settings…' }).click()
  await dialog.waitFor()
  check('its settings show how much it may wake by itself', (await dialog.getByLabel('Times a day, at most').inputValue()) === '30' && (await dialog.getByLabel('Stops waking at this much of its plan (%)').inputValue()) === '80' && !(await dialog.getByLabel('Paused').isChecked()))
  await dialog.getByLabel('Times a day, at most').fill('12')
  await dialog.getByLabel('Stops waking at this much of its plan (%)').fill('150')
  await dialog.getByLabel('Paused').check()
  await captureWindow(app, join(shotsDir, 'bots-settings.png'))
  await dialog.locator('footer button.primary').click()
  check('(saved)', await until(async () => (await dialog.count()) === 0))
  const limited = (await page.evaluate(() => window.oyakata.bots())).find((b) => b.id === bot.id)
  check('its limits are kept, within bounds, and it is paused', limited?.limits.wakesPerDay === 12 && limited?.limits.usagePercent === 100 && limited?.paused === true, JSON.stringify(limited))
  check('its row says it is paused', await until(async () => (await row.innerText()).includes('Paused')))
  await row.click({ button: 'right' })
  await page.locator('.options-menu.tab-menu').getByRole('menuitem', { name: 'Bot settings…' }).click()
  await dialog.waitFor()
  await dialog.getByLabel('Paused').uncheck()
  await dialog.locator('footer button.primary').click()
  check('unpaused there, it is paused no more', await until(async () => !(await page.evaluate(() => window.oyakata.bots())).find((b) => b.id === bot.id)?.paused))
  // Saving only its role keeps what changed while the settings were open: it paused by itself, and
  // another window changed one of its limits.
  await row.click({ button: 'right' })
  await page.locator('.options-menu.tab-menu').getByRole('menuitem', { name: 'Bot settings…' }).click()
  await dialog.waitFor()
  await page.evaluate((id) => window.oyakata.updateBot(id, { paused: true, limits: { wakesPerDay: 7 } }), bot.id)
  await dialog.getByLabel('Role').fill('Sum up the news that matters to us.')
  await dialog.locator('footer button.primary').click()
  check('(saved)', await until(async () => (await dialog.count()) === 0))
  const kept = (await page.evaluate(() => window.oyakata.bots())).find((b) => b.id === bot.id)
  check('saving only its role keeps the pause and the limit changed meanwhile', kept?.role === 'Sum up the news that matters to us.' && kept?.paused === true && kept?.limits.wakesPerDay === 7 && kept?.limits.usagePercent === 100, JSON.stringify(kept))
  await page.evaluate((id) => window.oyakata.updateBot(id, { paused: false, role: 'Read the news every morning.' }), bot.id)

  // Shown in another window, the bot is put in order there as its row does here.
  const first = await app.browserWindow(page)
  try {
    await page.locator('.side-section[aria-label="Workbenches"] .workbench', { hasText: 'Main' }).click()
    await page.locator('.workbench[aria-current="true"]', { hasText: 'Main' }).waitFor()
    // The sidebar switches before the main process gets the change. Until the native title
    // follows, openWindow can bring this window forward instead of making another one.
    const onMain = () => first.evaluate((win) => win.getTitle().startsWith('Main - '))
    if (!(await onMain())) {
      console.log('The sidebar has switched, waiting for the first window to switch to Main')
      if (!(await until(onMain))) throw new Error('The first window did not switch to Main')
    }
  } finally {
    await first.dispose()
  }
  const [other] = await Promise.all([
    app.waitForEvent('window', { timeout: 60_000 }),
    page.evaluate((id) => window.oyakata.openWindow(id), bot.workbenchId),
  ])
  await other.locator(`button.workbench.bot[data-bot-id="${bot.id}"][aria-current="true"]`).waitFor()
  const otherWork = other.locator('.pane').nth(1).locator('.tab', { hasText: 'Work' })
  const otherFront = () => other.locator('.pane').first().locator('.tab.on').innerText().catch(() => '')
  await otherWork.waitFor()
  check('another window shows the bot', (await otherWork.count()) === 1)
  // The blue line is on what each window shows: the bot's row there, the workbench's row here.
  const lined = (window) => window.evaluate(() => [...document.querySelectorAll('.workbench-list li')]
    .filter((li) => getComputedStyle(li, '::before').width === '3px')
    .map((li) => li.querySelector('.wb-name')?.textContent).join(','))
  check('the bot’s row has the blue line in the window that shows it, and not in the other', await until(async () => (await lined(other)) === bot.name && (await lined(page)) === 'Main'), `${await lined(other)} | ${await lined(page)}`)
  const places = (window) => window.evaluate((id) => {
    const row = document.querySelector(`button.workbench.bot[data-bot-id="${id}"]`)
    return [row, ...row.children].map((el) => Math.round(el.getBoundingClientRect().left)).slice(0, 3).join(',')
  }, bot.id)
  check('and the line moves nothing in the row', (await places(other)) === (await places(page)), `${await places(other)} | ${await places(page)}`)
  await otherWork.hover()
  await otherWork.getByRole('button', { name: 'Close tab Work' }).click()
  await other.locator('.pane').first().getByRole('button', { name: 'New session in this pane' }).click()
  check('there, something else is put in front of its conversation', await until(async () => !(await otherFront()).includes('News')), await otherFront())
  await underRow.click()
  check('its work picked here opens there beside the conversation', await until(async () => (await otherWork.count()) === 1), String(await other.locator('.pane').count()))
  check('and brings the conversation in front there', await until(async () => (await otherFront()).includes('News')), await otherFront())
  await other.locator('.pane').first().getByRole('button', { name: 'New session in this pane' }).click()
  await until(async () => !(await otherFront()).includes('News'))
  await row.click()
  check('its row clicked here brings the conversation in front there too', await until(async () => (await otherFront()).includes('News')), await otherFront())
  // Removed from here, it is sent to the window that shows it, which asks about its files.
  await page.evaluate(() => {
    window.alert = (message) => { window.removeNote = message }
    window.confirm = (message) => { window.removeAsked = message; return true }
  })
  await row.click({ button: 'right' })
  await page.locator('.options-menu.tab-menu').getByRole('menuitem', { name: 'Remove bot…' }).click()
  const note = async () => String(await page.evaluate(() => window.removeNote ?? ''))
  check('removing it here says to do it from the window that shows it', await until(async () => (await note()).includes('another window')), await note())
  check('and removes nothing here', (await page.evaluate(() => window.removeAsked)) === undefined && (await row.count()) === 1)
  await other.close()
  check('the other window closed, the bot is in this one again', await until(async () => !((await row.getAttribute('title')) ?? '').includes('another window')))

  // Away and back.
  await page.locator('.side-section[aria-label="Workbenches"] .workbench', { hasText: 'Main' }).click()
  check('another workbench can be switched to', await until(async () => (await row.getAttribute('aria-current')) === null))
  await row.click()
  check('its row opens its workbench again', await until(async () => (await row.getAttribute('aria-current')) === 'true' && (await home.count()) === 1))

  // A second bot comes from the group's ＋, with a colour of its own.
  await bots.getByRole('button', { name: 'New bot' }).click()
  await dialog.waitFor()
  await dialog.getByLabel('Name').fill('news')
  await dialog.locator('footer button.primary').click()
  check('a name another bot has is refused', await until(async () => (await dialog.locator('[role="alert"]').innerText().catch(() => '')) === 'Another bot has this name.'))
  await dialog.getByLabel('Name').fill('Tester')
  await dialog.locator('footer button.primary').click()
  check('another bot is listed too', await until(async () => (await bots.locator('button.workbench.bot').count()) === 2))
  const list = await page.evaluate(() => window.oyakata.bots())
  check('in a folder and colour of its own', list.length === 2 && list[0].folder !== list[1].folder && list[0].color !== list[1].color && list[1].color !== mainColor && existsSync(join(list[1].folder, 'AGENTS.md')), JSON.stringify(list.map((b) => [b.folder, b.color])))

  // Its menu: its settings, a new conversation, and removing it.
  const menu = page.locator('.options-menu.tab-menu')
  await row.click({ button: 'right' })
  check('its row has a menu', await until(async () => (await menu.locator('.menu-item').allInnerTexts()).join('|') === 'Show in this workbench|New conversation|New task|Bot settings…|Remove bot…'))
  await menu.getByRole('menuitem', { name: 'Bot settings…' }).click()
  await dialog.waitFor()
  check('its settings show what it has, its agent fixed', (await dialog.getByLabel('Name').inputValue()) === 'News' && (await dialog.getByLabel('Role').inputValue()) === 'Read the news every morning.' && (await dialog.locator('.bot-picks .agent-chip').isDisabled()))
  await dialog.getByLabel('Name').fill('Morning news')
  await dialog.getByLabel('Role').fill('Read the news at seven.')
  await dialog.locator('footer button.primary').click()
  check('saved, the dialog closes', await until(async () => (await dialog.count()) === 0))

  const renamed = bots.locator('button.workbench.bot', { hasText: 'Morning news' })
  check('its row takes the new name', await until(async () => (await renamed.count()) === 1))
  check('its role file is written again', /Read the news at seven\./.test(read(join(bot.folder, 'AGENTS.md'))))
  await renamed.click()
  check('and its conversation takes the name too', await until(async () => (await page.locator('.pane .tab', { hasText: 'Morning news' }).count()) === 1))

  // Folders are picked in a dialog of the system's own; here one is given as the dialog would.
  await page.evaluate(([id, folder]) => window.oyakata.updateBot(id, { projects: [folder] }), [bot.id, work])
  await renamed.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'New conversation' }).click()
  const renewedBot = async () => (await page.evaluate(() => window.oyakata.bots())).find((b) => b.id === bot.id)
  check('a new conversation has a new id', await until(async () => (await renewedBot())?.homeSessionId !== bot.homeSessionId))
  const renewed = await renewedBot()
  check('and is shown, started in its folder', await until(async () => (await page.locator(`.pane .chat[data-session-id="${renewed.homeSessionId}"]`).count()) === 1 &&
    read(join(data, `${renewed.homeSessionId}.starts`)).trim().toLowerCase() === bot.folder.toLowerCase()))
  check('the last one is put away', (await page.locator(`.chat[data-session-id="${bot.homeSessionId}"]`).count()) === 0)
  const folders = () => permissionsOf(renewed.homeSessionId)?.additionalDirectories
  check('it is given the folders the bot works in', await until(() => folders()?.length === 1 && folders()[0].toLowerCase() === work.toLowerCase()), JSON.stringify(folders()))

  // Answered in the window, without a dialog of the system.
  await page.evaluate(() => {
    window.confirm = (message) => {
      window.removeQuestion = message
      return true
    }
  })
  await renamed.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Remove bot…' }).click()
  const asked = async () => String(await page.evaluate(() => window.removeQuestion ?? ''))
  check('removing it is asked first, saying where its folder stays', await until(async () => (await asked()).includes(bot.folder)), await asked())
  check('then it is no longer listed', await until(async () => (await renamed.count()) === 0 && (await bots.locator('button.workbench.bot').count()) === 1))
  check('its folder is kept', existsSync(join(bot.folder, 'AGENTS.md')) && existsSync(join(bot.folder, 'MEMORY.md')))
  check('its workbench is gone, not left among the workbenches', !(await workbenchNames()).includes('Morning news'), JSON.stringify(await workbenchNames()))
  check('the work it started goes on, listed with its project', (await page.locator('.side-section[aria-label="Sessions"] .s-title', { hasText: 'Work' }).count()) >= 1)

  // A new task from the bot's side is one for it: from its menu, from its settings, and from the
  // page itself while the bot's own folder is the one in use.
  const tester = (await page.evaluate(() => window.oyakata.bots())).find((b) => b.name === 'Tester')
  const testerRow = bots.locator('button.workbench.bot', { hasText: 'Tester' })
  const agentPick = page.locator('select:has(option[value="claude"]):has(optgroup[label="Bots"])')
  const chosenAgent = () => agentPick.inputValue().catch(() => '')
  await testerRow.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'New task' }).click()
  check('a new task from a bot’s menu is for that bot', await until(async () => (await chosenAgent()) === `bot:${tester.id}`), await chosenAgent())
  await agentPick.selectOption('claude')
  const folderPick = page.locator('.scheduled-row label.grow select').first()
  check('turned over to an agent, it is not left in the bot’s folder', await until(async () => ![tester.folder, ''].includes(await folderPick.inputValue().catch(() => ''))), await folderPick.inputValue().catch(() => ''))
  await testerRow.click()
  await page.locator('.pane').first().locator(`.chat[data-session-id="${tester.homeSessionId}"]`).waitFor()
  await page.locator('.side-nav', { hasText: 'Scheduled' }).click()
  await page.getByRole('button', { name: 'New task' }).click()
  check('a new task begun in the bot’s folder is for that bot', await until(async () => (await chosenAgent()) === `bot:${tester.id}`), await chosenAgent())
  await testerRow.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Bot settings…' }).click()
  await dialog.waitFor()
  const schedule = dialog.getByRole('button', { name: 'New task' })
  await dialog.getByLabel('Role').fill('Something not saved.')
  check('with a change not saved, its settings do not lead away', await until(() => schedule.isDisabled()))
  await dialog.getByLabel('Role').fill(tester.role)
  await schedule.click()
  check('its settings lead to a new task for it', await until(async () => (await dialog.count()) === 0 && (await chosenAgent()) === `bot:${tester.id}`), await chosenAgent())
  check('and save nothing', (await page.evaluate(() => window.oyakata.bots())).find((b) => b.id === tester.id)?.role === tester.role)
  await page.getByLabel('Name').fill('Half written')
  await testerRow.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'New task' }).click()
  check('a task half written is not lost to another from the menu', await until(async () => (await page.getByLabel('Name').inputValue()) === 'Half written'))
  await page.locator('.side-section[aria-label="Workbenches"] .workbench', { hasText: 'Main' }).click()

  // The bot whose workbench is the last one: a workbench of the usual kind is made, as there is always one.
  await page.locator('.side-section[aria-label="Workbenches"] .workbench', { hasText: 'Main' }).click({ button: 'right' })
  await page.locator('.options-menu .menu-item', { hasText: 'Remove…' }).click()
  check('with Main removed, only the bot\'s workbench is left', await until(async () => (await workbenchNames()).length === 0), JSON.stringify(await workbenchNames()))
  await bots.locator('button.workbench.bot', { hasText: 'Tester' }).click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Remove bot…' }).click()
  check('removing that bot leaves a workbench of the usual kind', await until(async () => (await bots.locator('ul.bot-list').count()) === 0 && JSON.stringify(await workbenchNames()) === '["Main"]'), JSON.stringify(await workbenchNames()))
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
