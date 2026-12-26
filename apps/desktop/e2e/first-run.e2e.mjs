// End-to-end check of what the guide to a first session stands on, before it has a screen:
// whether the app is on its first run (kept apart from the state, never for someone who has used
// it), and whether each agent is ready, needs signing in, is not here, or cannot be told, as its
// own CLI says (stand-ins here: a test never runs an agent's real CLI). Drives a build of the app
// with Playwright.
//
//   pnpm build && node e2e/first-run.e2e.mjs
//
// Runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { shortenMainWaits } from './testClock.mjs'
import { waitInPage } from './waitInPage.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const root = tempFolder()
const fresh = join(root, 'fresh')
const used = join(root, 'used')
mkdirSync(fresh)
mkdirSync(used)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const launch = (userData, language = 'en') =>
  electron.launch({ executablePath: electronPath, args: [appDir], env: {
    ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language,
    OYAKATA_SCRATCH_ROOT: join(root, 'Oyakata', 'scratch'), CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'codex'), GROK_HOME: join(root, 'grok'),
  } })

const shots = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })

async function checkGuidance(page, language) {
  const heading = page.locator('.new-page').getByRole('heading', { level: 2, name: language === 'ja'
    ? 'エージェントとフォルダーを選んで始めましょう。' : 'Pick an agent and a folder to start.' })
  await heading.waitFor()
  // An agent not ready links to its maker's setup page, in the app's language where the maker has one.
  const agents = page.locator('.new-page').getByRole('radiogroup').first()
  for (const [name, english, japanese] of [
    ['Claude', 'https://code.claude.com/docs/en/setup', 'https://code.claude.com/docs/ja/setup'],
    ['Codex', 'https://learn.chatgpt.com/docs/codex/cli', 'https://learn.chatgpt.com/ja-JP/docs/codex/cli'],
  ]) {
    await agents.getByRole('radio', { name: new RegExp(name) }).click()
    const link = page.locator('.new-page .agent-next').getByRole('link')
    const expected = language === 'ja' ? japanese : english
    const href = await link.and(page.locator(`[href="${expected}"]`)).waitFor({ timeout: 40000 })
      .then(() => expected, () => link.getAttribute('href', { timeout: 1000 }).catch(() => 'no link'))
    check(`${name}'s setup guide opens in the app's language (${language})`, href === expected, href)
  }
  await agents.getByRole('radio', { name: /Claude/ }).click()
  // Set the renderer viewport directly: a hidden runner's desktop may clamp native window sizes.
  const client = await page.context().newCDPSession(page)
  try {
    // The last two are a small laptop (1366x768) at 125% and 150% scaling.
    for (const [width, height] of [[1600, 800], [800, 800], [1093, 614], [911, 512]]) {
      await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      await page.waitForFunction((width) => window.innerWidth === width, width)
      const fits = await heading.evaluate((h) => {
        const scroll = h.closest('.new-scroll')
        const title = h.getBoundingClientRect()
        const cards = [...scroll.querySelectorAll('.new-card')]
        return title.top - scroll.getBoundingClientRect().top <= 32 && cards.length >= 2
          && cards.every((card) => title.bottom <= card.getBoundingClientRect().top)
          && scroll.scrollWidth <= scroll.clientWidth
      })
      check(`guidance precedes the choices near the top without horizontal scrolling (${language}, ${width})`, fits)
      const { data } = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } })
      writeFileSync(join(shots, `new-session-${language}-${width}.png`), Buffer.from(data, 'base64'))
    }
  } finally {
    await client.send('Emulation.clearDeviceMetricsOverride')
    await client.detach()
  }
}

// Stand-ins for agents' CLIs, answering their sign-in checks as the real ones do.
const standIn = (name, body) => {
  const file = join(root, `${name}.mjs`)
  writeFileSync(file, body)
  return `node "${file}"`
}
const signedIn = standIn('claude-signed-in', `if (process.argv.slice(2).join(' ') === 'auth status') console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }))\n`)
const signedOut = standIn('claude-signed-out', `if (process.argv.slice(2).join(' ') === 'auth status') { console.log(JSON.stringify({ loggedIn: false })); process.exit(1) }\n`)
const codexSignedOut = standIn('codex-signed-out', `if (process.argv.slice(2).join(' ') === 'login status') { console.log('Not logged in'); process.exit(1) }\n`)
// A sign-in check answering in a form not known (changed, or failing).
const unreadable = standIn('claude-unreadable', `if (process.argv.slice(2).join(' ') === 'auth status') console.log('something went wrong')\n`)
const hangs = standIn('codex-hangs', `setInterval(() => {}, 1000)\n`)
// Gives no answer until it is ready (a file says so), then answers as a signed-in Grok does.
const grokReady = join(root, 'grok-ready')
const grokLater = standIn(
  'grok-later',
  `import { existsSync } from 'node:fs'\nif (!existsSync(${JSON.stringify(grokReady)})) setInterval(() => {}, 1000)\nelse if (process.argv[2] === 'models') console.log('You are logged in with test@example.com')\nelse console.log('1.0.0')\n`,
)
const missing = 'oyakata-no-such-agent-cli'

let app = await launch(fresh)
try {
  // A data folder never used: the first run, which opens the New session page by itself, once.
  let page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  const opened = await page.locator('.new-page').waitFor({ timeout: 15000 }).then(() => true, () => false)
  check('a data folder never used opens the New session page by itself', opened)
  check('one page, not one per pane', (await page.locator('.new-page').count()) === 1, String(await page.locator('.new-page').count()))
  // One pane until a session has started: two entrances side by side would only make one wonder which to press.
  check('the first run has one pane', (await page.locator('.pane').count()) === 1, String(await page.locator('.pane').count()))
  const capture = async (name) => {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents
      wc.invalidate()
      await new Promise((r) => setTimeout(r, 400))
      return (await wc.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shots, name), Buffer.from(png, 'base64'))
  }
  await capture('first-run-one-pane.png')
  const marked = await waitInPage(page, async () => !(await window.oyakata.firstRun()), null, 5000).then(() => true, () => false)
  check('opened, it is not the first run any more', marked)
  check('which is kept apart from the state', existsSync(join(fresh, 'first-run.json')))
  await checkGuidance(page, 'en')
  // With no folder yet, what is missing is said in the Folder card, right under its choices, not in the row of buttons at the foot.
  const folderNote = page.locator('.new-page .new-card[aria-label="Folder"] .new-note')
  const lastChoice = page.locator('.new-page .new-card[aria-label="Folder"] .pick-item.more').last()
  const [noteBox, choiceBox] = [await folderNote.boundingBox(), await lastChoice.boundingBox()]
  check('with no folder, the prompt sits right under the folder choices', (await folderNote.innerText()) === 'Choose a folder to start in.' && !!noteBox && !!choiceBox && noteBox.y >= choiceBox.y + choiceBox.height && noteBox.y - (choiceBox.y + choiceBox.height) < 30, JSON.stringify({ noteBox, choiceBox }))
  check('and no longer among the buttons at the foot', (await page.locator('.new-page .new-foot .new-note').count()) === 0)
  // Nothing has gone wrong yet: the prompt is in the colour of other guidance, not of an error.
  const noteColour = await folderNote.evaluate((el) => getComputedStyle(el).color)
  const errorColour = await page.evaluate(() => { const p = document.createElement('p'); p.style.color = 'var(--ask)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c })
  check('and it is not in the colour of an error', noteColour !== errorColour, noteColour)
  // No folder listed yet: the first choice has no line above it, as there is nothing to set it apart from.
  const firstChoice = page.locator('.new-page .new-card[aria-label="Folder"] .pick-list > .pick-item').first()
  check('with no folder listed, no empty line tops the folder choices', (await firstChoice.evaluate((el) => getComputedStyle(el).borderTopWidth)) === '0px')
  // Before a first session, the sidebar holds the way to one: no bots and no items yet.
  check('before a first session the sidebar shows neither bots nor items', (await page.locator('.sidebar .side-section.bots').count()) === 0 && (await page.locator('.sidebar .side-nav', { hasText: 'Items' }).count()) === 0)
  const [width, height] = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(640, 760))
  await page.waitForTimeout(500)
  check('in a narrow window the folder prompt is whole', !(await folderNote.evaluate((el) => el.scrollWidth > el.clientWidth || el.getBoundingClientRect().right > window.innerWidth)))
  const narrowPng = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shots, 'first-run-folder-prompt-narrow.png'), Buffer.from(narrowPng, 'base64'))
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [width, height])

  // Each agent as its own CLI says.
  const readiness = (vendor, command) => page.evaluate(([v, c]) => window.oyakata.checkAgent(v, c, true).then((r) => r.readiness), [vendor, command])
  check('an agent whose CLI says it is signed in is ready', (await readiness('claude', signedIn)) === 'ready')
  check('one whose CLI says it is signed out needs signing in', (await readiness('claude', signedOut)) === 'needs-sign-in')
  check('so does a Codex whose CLI says it is not logged in', (await readiness('codex', codexSignedOut)) === 'needs-sign-in')
  check('one whose sign-in check answers in a form not known cannot be told, and is not taken as ready', (await readiness('claude', unreadable)) === 'unknown')
  check('one whose CLI is not here is not installed', (await readiness('codex', missing)) === 'not-installed')

  // The first session started (a Shell, in a folder of its own): an empty pane comes beside it, once.
  const newPage = page.locator('.new-page')
  await newPage.getByRole('radiogroup', { name: 'Agent' }).getByRole('radio', { name: /^Shell/ }).click()
  await newPage.getByRole('radio', { name: /No project/ }).click()
  await newPage.getByRole('button', { name: /^Start/ }).click()
  const spread = await waitInPage(page, () => document.querySelectorAll('.pane').length === 2 && !!document.querySelector('.pane .xterm') && document.querySelectorAll('.pane')[1].querySelectorAll('.tab').length === 0, null, 20000).then(() => true, () => false)
  check('once the first session has started, an empty pane comes beside it', spread, String(await page.locator('.pane').count()))
  await capture('first-run-spread.png')
  const botsGroup = page.locator('.sidebar .side-section.bots')
  check('and the sidebar shows bots and items', await botsGroup.waitFor({ timeout: 5000 }).then(() => true, () => false) && (await page.locator('.sidebar .side-nav', { hasText: 'Items' }).count()) === 1)
  check('with no bot yet, New bot once, not again in the heading', (await botsGroup.locator('.bots-new').count()) === 1 && (await botsGroup.locator('.section-head .head-action').count()) === 0)
  await app.close()
  app = await launch(fresh)
  page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  await page.waitForTimeout(500)
  check('and stays as it is after a restart', (await page.locator('.pane').count()) === 2)

  // Not again after a restart, even with the state gone: the mark stands.
  await app.close()
  rmSync(join(fresh, 'state.json'), { force: true })
  app = await launch(fresh)
  page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  check('started again, it is not the first run', (await page.evaluate(() => window.oyakata.firstRun())) === false)
  await page.waitForTimeout(500)
  check('and the New session page is not opened by itself', (await page.locator('.new-page').count()) === 0)
  await app.close()

  app = await launch(join(root, 'fresh-ja'), 'ja')
  await checkGuidance(await app.firstWindow(), 'ja')
  await app.close()

  // Someone who has used the app (a state is there, written before the mark existed): never the first run.
  writeFileSync(
    join(used, 'state.json'),
    JSON.stringify({
      version: 2, chosenPermissions: true, sessions: [], workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'wb',
      settings: { defaultVendor: 'codex', commands: { claude: signedIn, codex: missing, grok: missing, antigravity: missing } },
    }),
  )
  app = await launch(used)
  page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  check('someone who has used the app is not on the first run', (await page.evaluate(() => window.oyakata.firstRun())) === false)
  await page.waitForTimeout(500)
  check('nor is the New session page opened for them', (await page.locator('.new-page').count()) === 0)
  check('and nothing is written for it', !existsSync(join(used, 'first-run.json')))
  check('their sidebar is as before, with no session too: bots and items', (await page.locator('.sidebar .side-section.bots').count()) === 1 && (await page.locator('.sidebar .side-nav', { hasText: 'Items' }).count()) === 1)
  await capture('first-run-used-before.png')
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  await page.locator('.new-page .agent.missing[data-vendor="codex"]').waitFor()
  check('an existing default is kept even if only another agent is installed',
    await page.locator('.new-page .agent[data-vendor="codex"]').getAttribute('aria-checked') === 'true')
  await app.close()

  // The New session page says it beside each agent.
  const listed = join(root, 'listed')
  const work = join(root, 'work')
  mkdirSync(listed)
  mkdirSync(work)
  writeFileSync(
    join(listed, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions: [{ id: 's_one', vendor: 'shell', cwd: work, title: 'One', createdAt: 1 }],
      workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_one' } }],
      activeWorkbenchId: 'wb',
      settings: { commands: { claude: signedIn, codex: codexSignedOut, grok: grokLater, antigravity: missing } },
    }),
  )
  app = await launch(listed)
  // The usage bar can start the same probes before the New session page opens.
  // Keep both deadlines (including the model lookup after a stalled sign-in).
  await shortenMainWaits(app, { 20_000: 4_000 })
  page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const agents = page.locator('.new-page').getByRole('radiogroup', { name: 'Agent' })
  const hint = (name) => agents.getByRole('radio', { name: new RegExp(name) }).locator('.pi-hint').allTextContents()
  // Both idle stand-ins reach the timeout. Check the IPC result while the page waits for
  // Grok's hint, using a different command from the Codex entry the page is checking.
  const started = Date.now()
  const [timedOut] = await Promise.all([
    page.evaluate((command) => window.oyakata.checkAgent('codex', command, true), hangs),
    agents.getByRole('radio', { name: /Grok/ }).filter({ hasText: 'Could not check' }).waitFor({ timeout: 40000 }).catch(() => {}),
  ])
  await shortenMainWaits(app, {})
  check('one whose check gives no answer in time cannot be told, and is not taken as not installed', timedOut.readiness === 'unknown' && timedOut.installed === null && timedOut.detail === 'The check timed out.' && timedOut.timedOut === true, `${JSON.stringify(timedOut)} after ${Math.round((Date.now() - started) / 1000)}s`)
  check('one ready says nothing more', !(await hint('Claude')).some((h) => /sign|install|check/i.test(h)), (await hint('Claude')).join(','))
  check('one signed out says so', (await hint('Codex')).includes('Not signed in'))
  check('one whose check gives no answer says it could not be checked', (await hint('Grok')).includes('Could not check'))
  check('one not here says it is not installed', (await hint('Antigravity')).includes('Not installed'))
  // In a narrow pane the name stays whole: what is said of the agent goes under it.
  const narrow = await agents.getByRole('radio', { name: /Antigravity/ }).evaluate((row) => {
    row.style.width = '150px'
    const label = row.querySelector('.pi-label')
    const said = { whole: label.scrollWidth <= label.clientWidth, under: row.querySelector('.pi-hint').offsetTop > label.offsetTop }
    row.style.width = ''
    return said
  })
  check('a narrow list keeps the whole name, with the note under it', narrow.whole && narrow.under, JSON.stringify(narrow))
  // Chosen, one that cannot start yet says what to do next, with the vendor's own page; the app runs none of it.
  const next = page.locator('.new-page .agent-next')
  check('one ready needs no next step', (await next.count()) === 0)
  await agents.getByRole('radio', { name: /Codex/ }).click()
  check('a signed-out agent offers a sign-in action', await next.getByRole('button', { name: 'Sign in', exact: true }).waitFor({ timeout: 5000 }).then(() => true, () => false))
  check('one signed out says how to sign in, in a terminal', (await next.innerText()).includes('Run codex login in a terminal to sign in.'), await next.innerText())
  check('with the vendor\'s own page', (await next.getByRole('link', { name: 'Setup guide' }).getAttribute('href')) === 'https://learn.chatgpt.com/docs/codex/cli')
  await agents.getByRole('radio', { name: /Antigravity/ }).click()
  check('one not here says so, with its page', (await next.innerText()).includes('Antigravity is not installed here.') && (await next.getByRole('link').getAttribute('href')) === 'https://antigravity.google/docs/getting-started?tab=cli')
  const startChat = page.locator('.new-page .start')
  const terminal = page.locator('.new-page .new-foot').getByRole('button', { name: /Start in the terminal/ })
  await page.locator('.new-page .pick-item.more', { hasText: 'No project' }).click()
  await page.locator('.new-page .pick-item[aria-checked="true"]', { hasText: 'No project' }).waitFor()
  check('a missing agent cannot start a chat or terminal, even with a folder', await startChat.isDisabled() && await terminal.isDisabled())
  await page.locator('.new-page textarea').press('Enter')
  await page.locator('.new-page textarea').press(process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter')
  check('neither keyboard shortcut leaves the draft', await next.getByRole('button', { name: 'Install', exact: true }).isVisible())
  // Checked again and still not there: it may be installed where the app does not look, so the way to say where is given.
  check('before it is checked again, nothing is said of the settings', (await next.getByRole('button', { name: 'Open settings' }).count()) === 0)
  await next.getByRole('button', { name: 'Check again' }).click()
  const openSettings = next.getByRole('button', { name: 'Open settings' })
  check('still not found, it says to enter its path in Settings', await openSettings.waitFor({ timeout: 20_000 }).then(() => true, () => false) && (await next.innerText()).includes('is still not found. If it is installed, enter its full path in Settings.'), await next.innerText())
  check('and can still be installed or looked for again', await next.getByRole('button', { name: 'Install', exact: true }).isVisible() && await next.getByRole('button', { name: 'Check again' }).isVisible())
  const stillPng = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shots, 'first-run-still-missing.png'), Buffer.from(stillPng, 'base64'))
  await openSettings.click()
  const agentRow = page.locator('[data-setting="agent-antigravity"]')
  check('Settings opens at that agent', await waitInPage(page, () => document.activeElement?.closest('[data-setting="agent-antigravity"]') !== null && document.activeElement !== document.body, null, 10_000).then(() => true, () => false), await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200)))
  check('where its command is set', await agentRow.locator('#agent-command-antigravity').isVisible())
  await page.keyboard.press('Escape')
  await agentRow.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const general = page.locator('.modal.settings .settings-nav [aria-current=page]')
  await general.waitFor()
  check('opened the usual way after that, Settings starts at General again', (await general.innerText()) === 'General', await general.innerText())
  await page.keyboard.press('Escape')
  await page.locator('.modal.settings').waitFor({ state: 'detached' })
  await agents.getByRole('radio', { name: /Grok/ }).click()
  const retry = next.getByRole('button', { name: 'Check again' })
  check('one that could not be checked can be checked again', await retry.waitFor({ timeout: 5_000 }).then(() => true, () => false), await next.innerText())
  check('a timeout still allows both start actions', await startChat.isEnabled() && await terminal.isEnabled())
  check('and has the vendor\'s own page too', (await next.getByRole('link', { name: 'Setup guide' }).getAttribute('href')) === 'https://docs.grok.com/build/overview')
  await agents.getByRole('radio', { name: /Codex/ }).click()
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shots, 'first-run-agents.png'), Buffer.from(png, 'base64'))

  // Checked again, with another agent chosen before the answer comes: the answer still reaches its
  // row, and its next step when chosen again.
  await agents.getByRole('radio', { name: /Grok/ }).click()
  writeFileSync(grokReady, '')
  await retry.click()
  await agents.getByRole('radio', { name: /Codex/ }).click()
  const grokTold = await agents.getByRole('radio', { name: /Grok/ }).filter({ hasNotText: 'Could not check' }).waitFor({ timeout: 30000 }).then(() => true, () => false)
  check('an answer that comes with another agent chosen reaches its row', grokTold, (await hint('Grok')).join(','))
  check('and its next step is the chosen agent\'s still', (await next.innerText()).includes('codex login'), await next.innerText())
  await agents.getByRole('radio', { name: /Grok/ }).click()
  const left = await next.count()
  check('chosen again, its next step reads the new answer', left === 0, left ? await next.innerText() : '')

  // An agent whose own CLI is run only once chosen (Antigravity): listed, only its program was
  // looked at, so its row says nothing yet (not "could not check"); chosen, it is asked, and the
  // row and the next step say what the CLI answered, with no button pressed.
  await app.close()
  const agyOut = standIn('agy-signed-out', `if (process.argv[2] === 'models') { console.log('Not logged in'); process.exit(1) }\nelse console.log('1.0.0')\n`)
  const lazy = join(root, 'lazy')
  mkdirSync(lazy)
  writeFileSync(
    join(lazy, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions: [{ id: 's_one', vendor: 'shell', cwd: work, title: 'One', createdAt: 1 }],
      workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_one' } }],
      activeWorkbenchId: 'wb',
      settings: { commands: { claude: signedIn, antigravity: agyOut } },
    }),
  )
  app = await launch(lazy)
  page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const lazyAgents = page.locator('.new-page').getByRole('radiogroup', { name: 'Agent' })
  const lazyHint = () => lazyAgents.getByRole('radio', { name: /Antigravity/ }).locator('.pi-hint').allTextContents()
  await page.waitForTimeout(1500)
  check('one run only when chosen says nothing while listed, not that it could not be checked', !(await lazyHint()).some((h) => /check|sign|install/i.test(h)), (await lazyHint()).join(','))
  await lazyAgents.getByRole('radio', { name: /Antigravity/ }).click()
  const toldOut = await lazyAgents.getByRole('radio', { name: /Antigravity/ }).filter({ hasText: 'Not signed in' }).waitFor({ timeout: 40000 }).then(() => true, () => false)
  check('chosen, it is asked by itself, and its row says it needs signing in', toldOut, (await lazyHint()).join(','))
  check('and its next step says how, with no "could not check"', (await page.locator('.new-page .agent-next').innerText().catch(() => '')).includes('sign in'), await page.locator('.new-page .agent-next').innerText().catch(() => ''))
  await app.close()

  // A session left by a previous version with no program to resume.
  const stopped = join(root, 'stopped')
  mkdirSync(stopped)
  writeFileSync(join(stopped, 'state.json'), JSON.stringify({
    version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 'lost' } }],
    sessions: [{ id: 'lost', vendor: 'codex', cwd: work, title: 'Lost', createdAt: 1, view: 'chat' }],
    settings: { commands: { codex: missing }, trustedFolders: [work] },
  }))
  app = await launch(stopped)
  page = await app.firstWindow()
  const guide = page.locator('.pane .agent-next')
  await guide.getByRole('button', { name: 'Install', exact: true }).waitFor({ timeout: 20000 })
  check('an exited chat shows setup instead of a restart loop', await guide.getByRole('link', { name: 'Setup guide' }).isVisible()
    && !(await page.locator('.pane').innerText()).includes('Restart'))
} finally {
  // Its folders go when it ends (see testData.mjs), as far as they can: removed here, a file
  // still held would fail the check after all it checked.
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
