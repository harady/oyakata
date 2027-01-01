// A side chat goes on: each question is asked of the copy of the conversation opened for the first one.
// It is a tab at the right, for the sessions that have one, kept while other sessions are shown; and the
// copy's process ends with its chat (restarted or archived) and with the app.
//
// Runs hidden like layout.e2e.mjs. No real agent is started: Claude Code is a small stand-in.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { command } from './commandKey.mjs'
import { claudeStandIn } from './featureStandIns.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const work = join(userData, 'web')
mkdirSync(work)
const clock = join(userData, 'clock')
writeFileSync(clock, '0')
const stories = { s_one: [[{ say: 'Settings are read once, as it starts.' }], [{ hold: true }]], s_two: [[{ say: 'The page has two steps now.' }]] }
writeFileSync(join(userData, 'claude-chat.mjs'), claudeStandIn({ stories, clock }))
const pidsFile = join(userData, 'copies.log')
const agentsFile = join(userData, 'agents.log')
// A copy says which of its questions it answers, and whether it was told of earlier ones.
writeFileSync(join(userData, 'claude.mjs'), `import { appendFileSync } from 'node:fs'
if (!process.argv.includes('--no-session-persistence')) {
  if (process.argv.includes('-p')) appendFileSync(${JSON.stringify(agentsFile)}, process.env.OYAKATA_SESSION_ID + ' ' + process.pid + '\\n')
  await import('./claude-chat.mjs')
}
else {
  appendFileSync(${JSON.stringify(pidsFile)}, process.pid + '\\n')
  let rest = ''
  let n = 0
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    for (let i; (i = rest.indexOf('\\n')) >= 0; ) {
      const text = JSON.parse(rest.slice(0, i)).message.content[0].text
      rest = rest.slice(i + 1)
      const asked = text.split('\\n').pop()
      if (asked === 'wait') continue
      // This one fails a moment later, as the next question is being typed.
      if (asked === 'fail here') {
        setTimeout(() => console.log(JSON.stringify({ type: 'result', is_error: true, result: 'no answer' })), 2000)
        continue
      }
      console.log(JSON.stringify({ type: 'result', is_error: false, result: 'Answer ' + ++n + ': ' + asked + (text.includes('Said in this side chat before') ? ' (told)' : '') }))
    }
  })
  // It would stay after its input ends, were it not stopped.
  setInterval(() => {}, 1000)
}
`)
const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [['s_one', 'Settings'], ['s_two', 'Sign-up']].map(([id, title], i) => ({ id, vendor: 'claude', cwd: work, title, createdAt: i + 1, view: 'chat', chatOnly: true })),
  workbenches: [{ id: 'wb_one', name: 'One', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1], children: [pane('p_one', 's_one'), pane('p_two', 's_two')] } }],
  activeWorkbenchId: 'wb_one',
  settings: { commands: { claude: `node "${join(userData, 'claude.mjs')}"` }, trustedFolders: [work] },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 20_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn()) return true
  return false
}
const copies = () => (existsSync(pidsFile) ? readFileSync(pidsFile, 'utf8').split('\n').filter(Boolean).map(Number) : [])
const alive = (pid) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
try {
  const page = await app.firstWindow()
  const size = (w, h) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h])
  await size(1400, 860)
  const paneOf = (title) => page.locator('.pane', { has: page.locator('.tab-title', { hasText: title }) })
  const boxOf = (title) => paneOf(title).locator('.composer-box textarea')
  const say = async (title, text, answer) => {
    await until(() => boxOf(title).isEnabled(), 60_000)
    await boxOf(title).fill(text)
    await boxOf(title).press('Enter')
    await until(async () => (await paneOf(title).locator('.chat-list').innerText()).includes(answer))
  }
  await say('Settings', 'How are settings read?', 'Settings are read once')
  await say('Sign-up', 'Make it shorter.', 'two steps now')

  const sidebar = page.locator('.right-side')
  const side = sidebar.locator('section.side-question')
  const typing = side.locator('textarea')
  const tabs = async () => (await sidebar.getByRole('tab').allInnerTexts()).join('|')
  const ask = async (text, answer) => {
    await typing.fill(text)
    await typing.press('Enter')
    return until(async () => (await side.innerText()).includes(answer))
  }
  await page.locator('.side-toggle').click()
  check('a session never asked beside has no Side chat tab', await tabs() === 'Files|Changes|History', await tabs())
  await page.locator('.side-toggle').click()

  await boxOf('Settings').click()
  await page.keyboard.press(command('Control+;'))
  check('the shortcut opens the side chat at the right', await until(() => side.isVisible()) && await tabs() === 'Files|Changes|History|Side chat', await tabs().catch(() => 'closed'))
  check('its box has the keyboard', await until(() => typing.evaluate((el) => el === document.activeElement)))
  check('a question is answered', await ask('Where are they kept?', 'Answer 1: Where are they kept?'), await side.innerText())
  check('the next one goes to the same copy', await ask('And then?', 'Answer 2: And then?') && copies().length === 1, await side.innerText())
  check('both are shown', (await side.innerText()).includes('Answer 1: Where are they kept?'))
  await captureWindow(app, join(shotsDir, 'side-chat-panel.png'))

  // While the agent works.
  await boxOf('Settings').fill('Now add a test.')
  await boxOf('Settings').press('Enter')
  check('it goes on while the agent works', await until(() => paneOf('Settings').locator('.composer .stop').isVisible()) && await ask('Is there a test already?', 'Answer 3: Is there a test already?'), await side.innerText())

  await boxOf('Sign-up').click()
  check('beside a session with none, the tab is gone', await until(async () => await tabs() === 'Files|Changes|History'), await tabs())
  await boxOf('Settings').click()
  check('and it is back with its session', await until(async () => (await side.innerText().catch(() => '')).includes('Answer 3:')))
  await typing.press('Escape')
  check('Escape closes the sidebar it opened', await until(async () => (await sidebar.count()) === 0))
  check('and the message box has the keyboard', await until(() => boxOf('Settings').evaluate((el) => el === document.activeElement)))
  await boxOf('Settings').fill('/btw And after that?')
  await boxOf('Settings').press('Enter')
  check('/btw opens it and asks', await until(async () => (await side.innerText().catch(() => '')).includes('Answer 4: And after that?')) && copies().length === 1)

  await typing.fill('wait')
  await typing.press('Enter')
  await side.getByRole('button', { name: 'Stop side chat' }).click()
  check('an answer can be stopped, and the question is back in the box', await until(async () => (await typing.inputValue()) === 'wait') && (await side.getByRole('alert').innerText()) === 'The side chat stopped.')
  check('its copy is ended', await until(() => !alive(copies()[0])))
  check('the next copy is told what was said', await ask('Go on.', 'Answer 1: Go on. (told)') && copies().length === 2, await side.innerText())

  await side.getByRole('button', { name: 'Start over' }).click()
  check('Start over empties it', await until(async () => !(await side.innerText()).includes('Answer')))
  check('and asks a copy that knows nothing of it', await ask('What is new?', 'Answer 1: What is new?') && !(await side.innerText()).includes('(told)') && copies().length === 3, await side.innerText())
  check('the one before is ended', await until(() => !alive(copies()[1])))

  // Restarted: its copy ends with it, and what was said stays.
  process.kill(Number(readFileSync(agentsFile, 'utf8').split('\n').findLast((line) => line.startsWith('s_one ')).split(' ')[1]))
  await page.getByRole('button', { name: 'Restart', exact: true }).first().click()
  check('the copy ends as its chat is restarted', await until(() => !alive(copies()[2])))
  await until(() => boxOf('Settings').isEnabled(), 60_000)
  check('after a restart it goes on', await ask('Still there?', 'Answer 1: Still there? (told)') && (await side.innerText()).includes('Answer 1: What is new?'), await side.innerText())

  await page.locator('.sidebar').getByText('Settings', { exact: true }).first().click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'Archive' }).first().click()
  check('and its copy ends as the session is archived', await until(() => !alive(copies()[3])))

  // No room beside the panes: over the message box.
  await size(620, 860)
  await boxOf('Sign-up').click()
  await page.keyboard.press(command('Control+;'))
  const frame = paneOf('Sign-up').locator('section.side-frame')
  check('in a narrow window it opens over the message box', await until(() => frame.isVisible()))
  await frame.locator('textarea').fill('Which step went?')
  await frame.locator('textarea').press('Enter')
  check('and answers there', await until(async () => (await frame.innerText()).includes('Answer 1: Which step went?')), await frame.innerText())
  await captureWindow(app, join(shotsDir, 'side-chat-frame.png'))
  check('one copy is open now', copies().filter(alive).length === 1)

  // A question that could not be answered, with the next one already typed, can still be read.
  const narrow = frame.locator('textarea')
  await narrow.fill('fail here')
  await narrow.press('Enter')
  await narrow.fill('and the next')
  await frame.getByRole('alert').waitFor({ timeout: 20_000 })
  check('the question that failed is still there to read', (await frame.locator('.side-asked', { hasText: 'fail here' }).count()) === 1, await frame.innerText())
  check('and what is typed since is left alone', (await narrow.inputValue()) === 'and the next', await narrow.inputValue())
  await narrow.press('Enter')
  check('asking the next one keeps the failed one in view', await until(async () => (await frame.innerText()).includes('and the next') && (await frame.locator('.side-asked', { hasText: 'fail here' }).count()) === 1), await frame.innerText())
} catch (err) {
  failed++
  console.error('FAIL', err)
} finally {
  await closeApp(app)
}
check('and none is left once the app has closed', await until(() => !copies().some(alive), 10_000))
console.log(failed ? `${failed} failed` : 'All passed')
process.exit(failed ? 1 : 0)
