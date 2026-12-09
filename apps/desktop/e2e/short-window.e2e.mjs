// A short window (a small laptop screen, or the system's scaling or the app's zoom turned up): the
// cards above the chat's input box give way, and the box and the controls under it stay reachable.
//
// Runs hidden like layout.e2e.mjs. No real agent is started: the Claude Code command is a small
// stand-in that asks for a permission, or asks a question.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const standIn = `const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0) }
if (!args.includes('-p')) setInterval(() => {}, 1000)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
out({ type: 'system', subtype: 'init', model: 'claude-sample', permissionMode: 'default', slash_commands: [] })
const ask = (id, tool_name, input, more) => out({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name, input, tool_use_id: 'toolu_' + id, ...more } })
let asked = false
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') { out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } }); continue }
    if (m.type !== 'user' || asked) continue
    asked = true
    if (JSON.stringify(m.message.content).includes('question')) {
      const options = ['Red', 'Blue', 'Green', 'Yellow'].map((label) => ({ label, description: 'One of the colors of the page' }))
      ask('q1', 'AskUserQuestion', { questions: [{ question: 'Which color should the page use?', header: 'Color', options, multiSelect: false }] }, { requires_user_interaction: true })
    } else {
      const rule = { toolName: 'Bash', ruleContent: 'npm run build -- --mode production --reporter verbose --output ./dist/the-release:*' }
      ask('w1', 'Bash', { command: 'npm run build && npm test\\n'.repeat(8), description: 'Build and test' }, { permission_suggestions: [{ type: 'addRules', rules: [rule], behavior: 'allow', destination: 'localSettings' }] })
    }
  }
})
`

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

/** Whether the middle of the element is inside the window and nothing lies over it. */
const reachable = (locator) =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return r.top >= 0 && r.bottom <= innerHeight && !!hit && (el === hit || el.contains(hit))
  })

for (const [kind, message, card] of [['permission', 'build', '.composer .approval'], ['question', 'question', '.composer .question-card']]) {
  const userData = tempFolder()
  const fake = join(userData, 'fake-claude.mjs')
  writeFileSync(fake, standIn)
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_one', vendor: 'claude', cwd: userData, title: 'Short', createdAt: 1, view: 'chat', chatOnly: true }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p1', sessionId: 's_one' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node "${fake}"` } },
  }))
  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1' },
  })
  try {
    const page = await app.firstWindow()
    const box = page.locator('.composer textarea').first()
    await box.waitFor()
    // A hidden window sets its own size again when it is first shown: wait for that, then shrink it.
    await page.waitForTimeout(1500)
    // The smallest window, zoomed in once or twice, as the app's own zoom allows.
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.setContentSize(800, 500)
      win.webContents.setZoomFactor(1.25)
    })
    await page.waitForFunction(() => innerHeight < 450)
    await box.fill(message)
    await box.press('Enter')
    await page.locator(card).waitFor({ timeout: 20_000 })
    // A second message waits above the box, as when the user goes on typing.
    await box.fill('and then publish it')
    await box.press('Enter')
    await page.locator('.chat-sent-card').first().waitFor()
    await page.waitForTimeout(500)
    await captureWindow(app, join(shotsDir, `short-window-${kind}.png`))

    for (const [what, locator] of [
      ['the input box', box],
      ['the send button', page.locator('.composer .send')],
      ['the model chip', page.locator('.model-chip')],
      ['the permission chip', page.locator('.permission-chip')],
    ]) check(`with a ${kind} card in a short window, ${what} can be reached`, await reachable(locator))

    check(`and nothing in the ${kind} card sticks out to the side`, await page.locator(card).evaluate((el) => el.scrollWidth <= el.clientWidth))

    const first = page.locator(card).getByRole('button', { name: kind === 'permission' ? 'Yes' : /Red/, exact: kind === 'permission' })
    await first.scrollIntoViewIfNeeded()
    check(`and the ${kind} card can still be answered`, await reachable(first))
  } finally {
    await closeApp(app)
  }
}
process.exit(failed ? 1 : 0)
