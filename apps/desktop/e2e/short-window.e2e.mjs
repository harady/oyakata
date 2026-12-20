// A short window (a small laptop screen, or the system's scaling or the app's zoom turned up): the
// cards above the chat's input box give way, and the box and the controls under it stay reachable.
//
// Runs hidden like layout.e2e.mjs. No real agent is started: the Claude Code command is a small
// stand-in that asks for a permission, or asks a question.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const standIn = `import { existsSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') {
  // A file beside this one makes the sign-in end in 2 days, which the chat tells above the session.
  const ending = existsSync(new URL('login-ending', import.meta.url)) ? { loginExpiresAt: new Date(Date.now() + 2 * 86_400_000).toISOString() } : {}
  console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', ...ending })); process.exit(0)
}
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
    const box = page.locator('.composer-box textarea')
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
// A walk through the main screens at the sizes of a small laptop: 1366x768 at 125% and 150% scaling
// leaves about 1093x614 and 911x512. In English and Japanese, each screen is looked at for what
// cannot be pressed (outside the window with nothing to scroll), what is cut off at the side, what
// needs sideways scrolling, and buttons lying over each other. A picture of each is kept.
const SIZES = [[911, 512], [1093, 614]]
const INTERACTIVE = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=menuitem], [role=checkbox], [role=switch]'

/** What is wrong with the screen as it stands: a list of short descriptions. */
const audit = (page, scope) =>
  page.evaluate(({ scope, selector }) => {
    const root = document.querySelector(scope) ?? document.body
    const problems = []
    const name = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''}[${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}]`
    const shown = []
    for (const el of root.querySelectorAll(selector)) {
      const r = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      if (r.width < 2 || r.height < 2 || style.visibility === 'hidden' || style.display === 'none' || el.closest('[hidden], [inert], [aria-hidden=true]')) continue
      // Where it can be seen: what lies out of a scrolled area is not on screen, so it is left out.
      let seen = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
      let clipped = false
      let scrollsY = false
      let scrollsX = false
      let sticks = false
      for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
        const s = getComputedStyle(p)
        const pr = p.getBoundingClientRect()
        if (pr.width === 0 || pr.height === 0) continue
        if (s.overflowX !== 'visible' || s.overflowY !== 'visible') seen = { left: Math.max(seen.left, pr.left), top: Math.max(seen.top, pr.top), right: Math.min(seen.right, pr.right), bottom: Math.min(seen.bottom, pr.bottom) }
        if (/(auto|scroll)/.test(s.overflowY)) scrollsY = true
        if (/(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth + 1) scrollsX = true
        if (/(hidden|clip)/.test(s.overflowX) && (r.right > pr.right + 1 || r.left < pr.left - 1)) sticks = true
        if (/(hidden|clip)/.test(s.overflowY) && !/(auto|scroll)/.test(s.overflowY) && (r.bottom > pr.bottom + 1 || r.top < pr.top - 1)) clipped = true
      }
      // A tab that has gone out of sight in the strip is reached with its scroll buttons.
      if (el.closest('.tab, .tab-scroll')) continue
      const outAtTheSide = r.right <= seen.left + 2 || r.left >= seen.right - 2
      const outAbove = r.bottom <= seen.top + 2 || r.top >= seen.bottom - 2
      if (outAtTheSide && !scrollsX) { problems.push(`out of the window at the side: ${name(el)}`); continue }
      if (outAbove && !scrollsY) { problems.push(`out of the window below or above, with nothing to scroll: ${name(el)}`); continue }
      if (outAtTheSide || outAbove) continue
      if (r.right > innerWidth + 1 || r.left < -1) problems.push(`beyond the window at the side: ${name(el)}`)
      else if (sticks) problems.push(`cut off at the side: ${name(el)}`)
      else if (scrollsX && !el.closest('.tab-strip, .tabs, [role=tablist], pre, code, table')) problems.push(`needs sideways scrolling: ${name(el)}`)
      if ((r.bottom > innerHeight + 1 || r.top < -1) && !scrollsY) problems.push(`beyond the window below or above, with nothing to scroll: ${name(el)}`)
      if (clipped && !scrollsY) problems.push(`cut off below: ${name(el)}`)
      // Something lying over its middle, so a press would not reach it.
      const cx = (Math.max(r.left, seen.left) + Math.min(r.right, seen.right)) / 2
      const cy = (Math.max(r.top, seen.top) + Math.min(r.bottom, seen.bottom)) / 2
      const hit = document.elementFromPoint(cx, cy)
      if (hit && !el.contains(hit) && !hit.contains(el) && !(el.labels && [...el.labels].some((l) => l.contains(hit)))) problems.push(`covered by ${name(hit)}: ${name(el)}`)
      // The words of a button running past its edge, unless it ends them with an ellipsis on purpose.
      if (!/^(input|select|textarea)$/i.test(el.tagName) && el.scrollWidth > el.clientWidth + 1 && style.textOverflow !== 'ellipsis' && !el.querySelector('[style*="ellipsis"]')) problems.push(`its words run past the edge: ${name(el)}`)
      shown.push({ el, r: { left: Math.max(r.left, seen.left), top: Math.max(r.top, seen.top), right: Math.min(r.right, seen.right), bottom: Math.min(r.bottom, seen.bottom), width: Math.min(r.right, seen.right) - Math.max(r.left, seen.left), height: Math.min(r.bottom, seen.bottom) - Math.max(r.top, seen.top) } })
    }
    for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) {
      const a = shown[i]
      const b = shown[j]
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left)
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top)
      if (w > 4 && h > 4 && w * h > 0.3 * Math.min(a.r.width * a.r.height, b.r.width * b.r.height)) problems.push(`lying over each other: ${name(a.el)} and ${name(b.el)}`)
    }
    if (document.documentElement.scrollWidth > innerWidth + 1) problems.push(`the page scrolls sideways (${document.documentElement.scrollWidth} > ${innerWidth})`)
    return [...new Set(problems)]
  }, { scope, selector: INTERACTIVE })

for (const language of ['en', 'ja']) {
  const userData = tempFolder()
  const work = join(userData, 'work')
  mkdirSync(work)
  const git = (...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: work, encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  mkdirSync(join(work, 'src', 'components', 'settings'), { recursive: true })
  writeFileSync(join(work, 'README.md'), 'one\n')
  git('add', 'README.md')
  git('commit', '-q', '-m', 'First')
  writeFileSync(join(work, 'README.md'), 'one\ntwo\n')
  writeFileSync(join(work, 'src', 'components', 'settings', 'a-component-with-a-very-long-name-for-the-settings-page-and-more.tsx'), 'export {}\n')
  const one = (id, title) => ({ id, vendor: 'shell', cwd: work, title, createdAt: 1 })
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [one('s_a', 'Frontend'), one('s_b', 'Api')],
    workbenches: [
      { id: 'wb_pair', name: 'Pair', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p_a', sessionId: 's_a' }, { kind: 'pane', id: 'p_b', sessionId: 's_b' }] } },
    ],
    activeWorkbenchId: 'wb_pair',
  }))
  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), CODEX_HOME: join(userData, 'codex'), GROK_HOME: join(userData, 'grok'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, OYAKATA_TRUST_ALL_FOLDERS: '1' },
  })
  try {
    const page = await app.firstWindow()
    await page.locator('.pane').first().waitFor()
    await page.waitForTimeout(1500)
    const client = await page.context().newCDPSession(page)
    for (const [width, height] of SIZES) {
      await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      await page.waitForFunction((w) => innerWidth === w, width)
      const look = async (what, scope = 'body') => {
        await page.waitForTimeout(400)
        const problems = await audit(page, scope)
        check(`${what} (${language}, ${width}x${height}) has nothing cut off, out of reach or lying over another`, problems.length === 0, problems.slice(0, 6).join('; '))
        const { data } = await client.send('Page.captureScreenshot', { format: 'png' })
        writeFileSync(join(shotsDir, `small-screen-${what.replace(/[^a-z0-9]+/gi, '-').replace(/-$/, '').toLowerCase()}-${language}-${width}.png`), Buffer.from(data, 'base64'))
      }
      await look('two panes side by side')
      // The New session page.
      await page.locator('.sidebar').getByRole('button', { name: language === 'ja' ? /新しいセッション/ : /^New session$/ }).first().click()
      await page.locator('.new-page').waitFor()
      await look('the New session page')
      if (language === 'en' && width === 911) {
        // Exercise the unmodified audit against one failure at a time.
        const button = page.locator('.new-page .primary.start').first()
        await button.waitFor()
        for (const defect of ['partial', 'gone', 'overlap', 'cover', 'horizontal', 'label']) {
          const state = await button.evaluate((el, defect) => {
            const rect = el.getBoundingClientRect()
            const parent = document.createElement('div')
            parent.id = 'sample-case'
            parent.style.cssText = 'position:fixed;z-index:10000;left:30px;top:70px;width:110px;height:54px;overflow:hidden'
            document.body.append(parent)
            const clone = el.cloneNode(true)
            clone.className = 'sample-action'
            clone.textContent = 'Sample action'
            clone.style.cssText = 'position:absolute;top:2px;left:0;width:100px;height:32px;white-space:nowrap'
            parent.append(clone)
            if (defect === 'partial') clone.style.left = '60px'
            if (defect === 'gone') {
              parent.remove()
              el.style.setProperty('transform','translateX(-2000px)','important')
              el.style.setProperty('transition','none','important')
              return {originalLeft:rect.left,right:el.getBoundingClientRect().right,scrollWidth:document.documentElement.scrollWidth}
            }
            if (defect === 'overlap' || defect === 'cover') {
              const other = document.createElement(defect === 'cover' ? 'div' : 'button')
              other.textContent = 'Above'
              other.style.cssText = clone.style.cssText + ';background:white;z-index:2'
              parent.append(other)
            }
            if (defect === 'horizontal') {parent.style.overflowX='auto';clone.style.width='180px'}
            if (defect === 'label') {clone.style.overflow='hidden';clone.textContent='This button has a long label that should wrap'}
            return {button:clone.scrollWidth,visible:clone.clientWidth,parent:parent.scrollWidth,available:parent.clientWidth}
          }, defect)
          const issues = await audit(page, defect === 'gone' ? 'body' : '#sample-case')
          console.log('Sample', defect, JSON.stringify(state), JSON.stringify(issues))
          check('screen after ' + defect, issues.length === 0, issues.join('; '))
          await button.evaluate(el => {
            document.getElementById('sample-case')?.remove()
            el.style.removeProperty('transform')
            el.style.removeProperty('transition')
          })
        }
        await closeApp(app)
        process.exit(failed ? 1 : 0)
      }
      // The dialog that makes a bot, with its role filled in at length.
      await page.locator('.new-page button.new-bot').click()
      const botDialog = page.locator('dialog.create-bot')
      await botDialog.waitFor()
      await botDialog.locator('textarea, input[type=text]').first().fill('Morning news reader with a long name')
      await look('the Create a bot dialog', 'dialog.create-bot')
      await page.keyboard.press('Escape')
      await botDialog.waitFor({ state: 'detached' })
      // The Changes list at the side, with files whose names are long.
      await page.locator('.sidebar .session', { hasText: 'Frontend' }).first().click()
      await page.keyboard.press(command('Control+Shift+D'))
      await page.locator('.right-side').waitFor({ timeout: 15_000 })
      await page.locator('.right-side .changes-file-row').first().waitFor({ timeout: 15_000 }).catch(async (error) => { throw new Error(`${error.message}\nThe side panel says: ${(await page.locator('.right-side').innerText()).slice(0, 300)}`) })
      await look('the Changes list')
      await page.keyboard.press(command('Control+Shift+D'))
      await page.locator('.right-side').waitFor({ state: 'detached' })
      // The scheduled page.
      const scheduled = page.locator('.sidebar').getByRole('button', { name: language === 'ja' ? /予定/ : 'Scheduled' }).first()
      if (await scheduled.count()) { await scheduled.click(); await look('the scheduled page') }
      // Every group of the settings.
      await page.getByRole('button', { name: language === 'ja' ? '設定' : 'Settings' }).first().click()
      const modal = page.locator('.modal.settings')
      await modal.waitFor()
      const groups = await modal.locator('.settings-nav button').count()
      check(`the settings list their groups (${language}, ${width}x${height})`, groups >= 5, String(groups))
      for (let i = 0; i < groups; i++) {
        const button = modal.locator('.settings-nav button').nth(i)
        const label = (await button.innerText()).trim()
        await button.click()
        await look(`settings group ${i + 1} ${label}`, '.modal.settings')
      }
      await page.keyboard.press('Escape')
      await modal.waitFor({ state: 'detached' })
    }
    await client.send('Emulation.clearDeviceMetricsOverride')
  } finally {
    await closeApp(app)
  }
}
// The chat with a card waiting and the sign-in banner above it, in both languages and at both sizes.
for (const language of ['en', 'ja']) for (const [kind, message, card] of [['permission', 'build', '.composer .approval'], ['question', 'question', '.composer .question-card']]) {
  const userData = tempFolder()
  const fake = join(userData, 'fake-claude.mjs')
  writeFileSync(fake, standIn)
  writeFileSync(join(userData, 'login-ending'), '')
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
    env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, OYAKATA_TRUST_ALL_FOLDERS: '1' },
  })
  try {
    const page = await app.firstWindow()
    const box = page.locator('.composer-box textarea')
    await box.waitFor()
    await page.waitForTimeout(1500)
    const client = await page.context().newCDPSession(page)
    const [width, height] = SIZES[0]
    await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await page.waitForFunction((w) => innerWidth === w, width)
    await page.locator('.pane .login-ending').waitFor({ timeout: 20_000 })
    await box.fill(message)
    await box.press('Enter')
    await page.locator(card).waitFor({ timeout: 20_000 })
    await box.fill('and then publish it')
    await box.press('Enter')
    await page.locator('.chat-sent-card').first().waitFor()
    for (const [w, h] of SIZES) {
      await client.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false })
      await page.waitForFunction((x) => innerWidth === x, w)
      await page.waitForTimeout(500)
      const problems = await audit(page, 'body')
      check(`the chat with a ${kind} card and the sign-in banner (${language}, ${w}x${h}) has nothing cut off, out of reach or lying over another`, problems.length === 0, problems.slice(0, 6).join('; '))
      const { data } = await client.send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(shotsDir, `small-screen-chat-${kind}-${language}-${w}.png`), Buffer.from(data, 'base64'))
    }
    const firstButton = page.locator(card).locator('button').first()
    await firstButton.scrollIntoViewIfNeeded()
    check(`and the ${kind} card can be answered from its first button (${language})`, await reachable(firstButton))
  } finally {
    await closeApp(app)
  }
}
process.exit(failed ? 1 : 0)
