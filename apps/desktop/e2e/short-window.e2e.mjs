// A short window (a small laptop screen, or the system's scaling or the app's zoom turned up): the
// cards above the chat's input box give way, and the box and the controls under it stay reachable.
//
// Runs hidden like layout.e2e.mjs. No real agent is started: the Claude Code command is a small
// stand-in that asks for a permission, or asks a question.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:net'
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
    // The smallest window, zoomed in once or twice, as the app's own zoom allows. A hidden window sets its
    // own size again when it is first shown, however long that takes: shrink it until it stays so.
    let short = 0
    for (const end = Date.now() + 30_000; short < 4 && Date.now() < end; ) {
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        win.setContentSize(800, 500)
        win.webContents.setZoomFactor(1.25)
      })
      await page.waitForTimeout(500)
      short = await page.evaluate(() => innerHeight < 450) ? short + 1 : 0
    }
    if (short < 4) throw new Error(`the window stays ${await page.evaluate(() => innerHeight)}px high`)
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
// A narrow pane, as after a few splits: the message box keeps a width to type in, and its buttons stay in the pane.
{
  const userData = tempFolder()
  const fake = join(userData, 'fake-claude.mjs')
  writeFileSync(fake, standIn)
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: ['one', 'two'].map((id, i) => ({ id: `s_${id}`, vendor: 'claude', cwd: userData, title: id, createdAt: i + 1, view: 'chat', chatOnly: true })),
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'n1', direction: 'row', sizes: [0.12, 0.88], children: [{ kind: 'pane', id: 'p1', sessionId: 's_one' }, { kind: 'pane', id: 'p2', sessionId: 's_two' }] } }],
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
    const pane = page.locator('.pane').first()
    const box = pane.locator('.composer-box textarea')
    await box.waitFor({ state: 'attached' })
    await page.waitForTimeout(1500)
    const wide = await box.evaluate((el) => [el.closest('.pane').clientWidth, el.clientWidth])
    check('in a narrow pane, the message box keeps a width to type in', wide[1] >= 60, `pane ${wide[0]}, box ${wide[1]}`)
    await box.fill('build', { timeout: 5000 }).catch(() => {})
    check('and takes a message', (await box.inputValue()) === 'build')
    check('its send button can be pressed', await reachable(pane.locator('.composer .send')))
    await captureWindow(app, join(shotsDir, 'narrow-pane.png'))
  } finally {
    await closeApp(app)
  }
}

// A walk through the main screens at the sizes of a small laptop: 1366x768 at 125% and 150% scaling
// leaves about 1093x614 and 911x512. In English and Japanese, each screen is looked at for what
// cannot be pressed (outside the window with nothing to scroll), what is cut off at the side, what
// needs sideways scrolling, and buttons lying over each other. A picture of each is kept.
const SIZES = [[1093, 614], [911, 512]]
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
      // Not seen until its row is pointed at (“+ Also send” over the end of an agent's row).
      if (style.opacity === '0') continue
      // Folded away in a closed <details> (its summary aside): not drawn, though it may still be given a place.
      if (el.closest('details:not([open])') && !el.closest('summary')) continue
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

/** Waits for what moves to come to rest: the animations that end, the fonts, and two drawn frames. */
const settle = async (page) => {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.effect?.getTiming().iterations === Infinity) && document.fonts.status === 'loaded')
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
}
const freePort = () => new Promise((done) => { const server = createServer().listen(0, () => { const { port } = server.address(); server.close(() => done(port)) }) })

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
    settings: { commands: { claude: `node "${join(userData, 'fake-claude.mjs')}"` } },
  }))
  writeFileSync(join(userData, 'fake-claude.mjs'), standIn)
  const phonePort = await freePort()
  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), CODEX_HOME: join(userData, 'codex'), GROK_HOME: join(userData, 'grok'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, OYAKATA_TRUST_ALL_FOLDERS: '1', OYAKATA_MOBILE_PORT: String(phonePort), OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }) },
  })
  try {
    const page = await app.firstWindow()
    await page.locator('.pane').first().waitFor()
    const client = await page.context().newCDPSession(page)
    for (const [width, height] of SIZES) {
      await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      await page.waitForFunction((w) => innerWidth === w, width)
      const look = async (what, scope = 'body') => {
        await settle(page)
        const problems = await audit(page, scope)
        check(`${what} (${language}, ${width}x${height}) has nothing cut off, out of reach or lying over another`, problems.length === 0, problems.slice(0, 6).join('; '))
        const { data } = await client.send('Page.captureScreenshot', { format: 'png' })
        writeFileSync(join(shotsDir, `small-screen-${what.replace(/[^a-z0-9]+/gi, '-').replace(/-$/, '').toLowerCase()}-${language}-${width}.png`), Buffer.from(data, 'base64'))
      }
      await look('two panes side by side')
      if (language === 'en' && width === SIZES[0][0]) {
        // The walk must see what it looks for: put three faults on the page, and look.
        await page.evaluate(() => {
          const box = document.createElement('div')
          box.id = 'planted-faults'
          box.innerHTML = '<button style="position:fixed;left:-2000px;top:10px">Gone</button>'
            + '<button style="position:fixed;left:300px;top:300px">Covered</button><div style="position:fixed;left:290px;top:290px;width:200px;height:60px;background:#fff"></div>'
            + '<button style="position:fixed;left:300px;top:200px;width:96px;white-space:nowrap">A button whose words are far too long to fit</button>'
          document.body.append(box)
        })
        const found = (await audit(page, 'body')).join(' | ')
        check('the walk finds a control moved out of the window', /out of the window at the side: button\[Gone\]/.test(found), found)
        check('and one with something lying over it', /covered by .*: button\[Covered\]/.test(found), found)
        check('and words running past the edge of their button', /its words run past the edge: button\[A button/.test(found), found)
        await page.evaluate(() => document.getElementById('planted-faults')?.remove())
      }
      // The New session page.
      await page.locator('.sidebar').getByRole('button', { name: language === 'ja' ? /新しいセッション/ : /^New session$/ }).first().click()
      await page.locator('.new-page').waitFor()
      // The page's tab says it in the app's language, to a screen reader too.
      if (language === 'ja') check('the New session tab closes by its Japanese name', (await page.locator('.tab-x').evaluateAll((xs) => xs.map((x) => x.getAttribute('aria-label')))).every((label) => !/New session/.test(label ?? '')))
      await look('the New session page')
      // The dialog that makes a bot, with its role filled in at length.
      await page.locator('.side-section.bots .bots-new').click()
      const botDialog = page.locator('dialog.create-bot')
      await botDialog.waitFor()
      await botDialog.getByLabel(language === 'ja' ? '名前' : 'Name', { exact: true }).fill('Morning news reader with a long name')
      await look('the Create a bot dialog', 'dialog.create-bot')
      if (width === SIZES[SIZES.length - 1][0]) {
        // Made, the bot is listed in the sidebar under its long name.
        await botDialog.getByLabel(language === 'ja' ? '役割' : 'Role', { exact: true }).fill('Read the news every morning.')
        await botDialog.locator('footer button.primary').click()
        await page.locator('.side-section.bots button.workbench.bot').first().waitFor({ timeout: 30_000 }).catch(async (error) => { throw new Error(`${error.message}\nThe dialog says: ${(await botDialog.innerText().catch(() => 'nothing: it is gone')).slice(-300)}`) })
        await look('the bot list in the sidebar')
        await page.locator('.sidebar .session', { hasText: 'Frontend' }).first().click()
      } else {
        await page.keyboard.press('Escape')
        await botDialog.waitFor({ state: 'detached' })
      }
      // The Changes list at the side, with files whose names are long.
      await page.locator('.sidebar .session', { hasText: 'Frontend' }).first().click()
      await page.keyboard.press(command('Control+Shift+D'))
      await page.locator('.right-side').waitFor({ timeout: 15_000 })
      await page.locator('.right-side .changes-file-row').first().waitFor({ timeout: 15_000 }).catch(async (error) => { throw new Error(`${error.message}\nThe side panel says: ${(await page.locator('.right-side').innerText()).slice(0, 300)}`) })
      await look('the Changes list')
      await page.keyboard.press(command('Control+Shift+D'))
      await page.locator('.right-side').waitFor({ state: 'detached' })
      // The scheduled page.
      const scheduled = page.locator('.sidebar').getByRole('button', { name: language === 'ja' ? /スケジュール/ : 'Scheduled' }).first()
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
        if (await modal.locator('[data-setting=phone]').count()) {
          // The phone window opened: served over Tailscale (stand-ins on this computer) and showing a pairing code.
          await modal.getByRole('checkbox', { name: language === 'ja' ? 'スマートフォンで Oyakata を開く' : 'Open Oyakata on the phone' }).check()
          // At the second size it is already served, and a code may still be shown.
          const serve = modal.getByRole('button', { name: language === 'ja' ? 'Tailscale で公開' : 'Serve over Tailscale' })
          // Wait for either, so a slow machine is not counted before the page has answered.
          await serve.or(modal.locator('.mobile-url')).first().waitFor()
          if (await serve.count()) await serve.click()
          await modal.locator('.mobile-url').waitFor()
          const pair = modal.getByRole('button', { name: language === 'ja' ? 'ペアリングコードを表示' : 'Show a pairing code' })
          await pair.or(modal.locator('.mobile-qr')).first().waitFor()
          if (await pair.count()) await pair.click()
          await modal.locator('.mobile-qr').waitFor()
          await look(`the phone window with its pairing code ${i + 1}`, '.modal.settings')
        }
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
      await settle(page)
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
