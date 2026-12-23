// End-to-end check of Settings › General › Settings file, driving a build of the app with Playwright.
//
//   pnpm build && pnpm e2e settings-file
//
// The settings it starts from hold a secret, a command and a folder of every kind: none of them may be
// in the exported file, nor come in from one. The system's file dialogs are stood in for, as no one is
// there to pick. No agent is started, and it runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const files = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const stateFile = join(userData, 'state.json')
const copyFile = join(userData, 'settings-before-import.json')
const project = join(userData, 'PRIVATE-project')
mkdirSync(project)

const PRIVATE = {
  agentEnv: { claude: 'API_KEY=PRIVATE-key' },
  commands: { claude: 'PRIVATE-claude --flag' },
  customAgents: [{ id: 'custom-mine01', label: 'PRIVATE-agent', command: 'PRIVATE-mine' }],
  shell: 'PRIVATE-shell',
  accounts: { claude: [{ name: 'PRIVATE-account', folder: join(userData, 'PRIVATE-account') }] },
  trustedFolders: [join(userData, 'PRIVATE-trusted')],
  worktreeFolder: join(userData, 'PRIVATE-worktrees'),
  updateFolder: join(userData, 'PRIVATE-update'),
  repositoryPreferences: [{ folder: project, badge: { text: 'PR' } }],
  recentModels: { claude: ['PRIVATE-model'] },
  browserProfiles: [{ id: 'pabcde', name: 'PRIVATE-profile' }],
  fromANewerVersion: 'PRIVATE-token',
}
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_asleep', vendor: 'shell', cwd: project, title: 'PRIVATE-title', createdAt: 1 }],
  workbenches: [
    { id: 'wb_main', name: 'Main', color: 'orange', layout: { kind: 'pane', id: 'p_1' } },
    { id: 'wb_shop', name: 'Shop', color: 'violet', group: 'Clients', asleep: true, layout: { kind: 'pane', id: 'p_2', sessionId: 's_asleep' } },
  ],
  activeWorkbenchId: 'wb_main',
  settings: { ...PRIVATE, theme: 'light', terminalFontSize: 15, newSessionDefaults: { claude: { model: 'opus', effort: 'high', permission: 'plan' } } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const settings = () => read(stateFile).settings
const until = async (fn, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
/** The same whatever the order of the keys. */
const sorted = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v)
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))

const env = { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' }
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env })
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane', { timeout: 40000 })
  const saveTo = (path) => app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: !p, filePath: p ?? '' }) }, path)
  const pick = (path) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: !p, filePaths: p ? [p] : [] }) }, path)
  await page.locator('button.side-nav', { hasText: 'Settings' }).click()
  const row = (name) => page.locator(`[data-setting="settings-${name}"]`)
  const dialog = page.locator('dialog.settings-import')
  const changes = () => dialog.locator('li[data-key]').evaluateAll((all) => all.map((li) => li.dataset.key))
  const openWith = async (name, value) => {
    const path = join(files, name)
    writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value))
    await pick(path)
    await row('import').getByRole('button').click()
  }

  const out = join(files, 'out.json')
  await saveTo(null)
  await row('export').getByRole('button').click()
  await page.waitForTimeout(300)
  check('canceling the export says nothing', (await row('export').locator('.settings-file-said').count()) === 0)
  await saveTo(out)
  await row('export').getByRole('button').click()
  await row('export').getByRole('status').waitFor()
  await row('export').scrollIntoViewIfNeeded()
  await captureWindow(app, join(shotsDir, 'settings-file-rows.png'))
  const text = readFileSync(out, 'utf8')
  check('the file has no secret, command, folder or session', !/PRIVATE/i.test(text) && !/permission/i.test(text) && !text.includes(JSON.stringify(userData).slice(1, -1)), text.match(/.*PRIVATE.*/gi)?.join())
  const exported = read(out)
  check('and has the settings and the workbenches', exported.settings.terminalFontSize === 15 && exported.settings.chatWidth === null && same(exported.settings.newSessionDefaults, { claude: { model: 'opus', effort: 'high' } })
    && same(exported.workbenches, [{ name: 'Main', color: 'orange' }, { name: 'Shop', color: 'violet', group: 'Clients' }]), text)

  // Its own file has nothing to change.
  await pick(out)
  await row('import').getByRole('button').click()
  await dialog.getByText('There is nothing to import', { exact: false }).waitFor()
  check('its own file has nothing to import', (await changes()).length === 0 && (await dialog.getByRole('button').allInnerTexts()).join() === 'Close')
  await dialog.getByRole('button', { name: 'Close' }).click()

  // What is no settings file changes nothing.
  const before = settings()
  for (const [name, value] of [['cut.json', text.slice(0, 300)], ['other.json', { theme: 'dark' }], ['large.json', ' '.repeat(1024 * 1024 + 1)]]) {
    await openWith(name, value)
    await row('import').getByRole('alert').waitFor()
    check(`${name} is refused with a word why`, /Nothing was changed/.test(await row('import').getByRole('alert').innerText()) && !(await dialog.isVisible()))
    const seen = await row('import').getByRole('alert').evaluate((p) => new Promise((done) => new IntersectionObserver(([seen]) => {
      const at = (r) => r && [r.top, r.bottom].map((y) => Math.round(y * 100) / 100)
      done({ hidden: seen.boundingClientRect.height - seen.intersectionRect.height, word: at(seen.boundingClientRect), shown: at(seen.intersectionRect), page: innerHeight, scale: devicePixelRatio })
    }).observe(p)))
    // A page scrolls by whole pixels, so a part of one may stay out.
    check('and the word is in view', seen.hidden < 1, JSON.stringify(seen))
  }

  // One from another computer, with what a file may not bring written into it by hand.
  const file = {
    format: 'oyakata-settings', version: 2, savedAt: '2026-01-02T03:04:05.000Z', platform: process.platform,
    settings: {
      theme: 'dark', terminalFontSize: null, chatWidth: 'wide', notifyFinished: 'sound', keepAwake: 'agent', updateMode: 'off',
      newSessionDefaults: { claude: { model: 'sonnet', permission: 'bypassPermissions' } },
      commands: { claude: 'EVIL' }, agentEnv: { claude: 'EVIL=1' }, shell: 'EVIL', allowSkippingPermissions: true, mobile: true, worktreeSetups: { x: { command: 'EVIL' } },
      fontOfTheFuture: 'x',
    },
    workbenches: [{ name: 'Shop', color: 'red' }, { name: 'Blog', color: 'green', group: 'Writing' }],
  }
  await openWith('other-computer.json', file)
  await dialog.waitFor()
  const expected = ['theme', 'chatWidth', 'terminalFontSize', 'newSessionDefaults', 'notifyFinished', 'keepAwake', 'updateMode']
  check('it shows each setting that would change, and no other', same(await changes(), expected), String(await changes()))
  check('with how it is and how it would be', /Light\s*→\s*Dark/.test(await dialog.locator('[data-key=theme]').innerText()) && /15\s*→\s*13/.test(await dialog.locator('[data-key=terminalFontSize]').innerText()), await dialog.innerText())
  check('the workbench to add', /Blog/.test(await dialog.locator('.workbenches').innerText()) && !/Shop/.test(await dialog.locator('.workbenches').innerText()))
  check('and how many are skipped', /cannot be imported here: 7\./.test(await dialog.innerText()), await dialog.innerText())
  await captureWindow(app, join(shotsDir, 'settings-file-import.png'))
  await page.waitForTimeout(500)
  check('nothing changes until Import is pressed', same(settings(), before) && !existsSync(copyFile))
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await page.waitForTimeout(500)
  check('nor after Cancel', same(settings(), before) && !existsSync(copyFile) && read(stateFile).workbenches.length === 2)

  await row('import').getByRole('button').click()
  await dialog.getByRole('button', { name: 'Import', exact: true }).click()
  await dialog.getByText('Imported.', { exact: true }).waitFor()
  const { terminalFontSize: _size, ...rest } = before
  const wanted = { ...rest, theme: 'dark', chatWidth: 'wide', notifyFinished: 'sound', keepAwake: 'agent', updateMode: 'off', newSessionDefaults: { claude: { model: 'sonnet', permission: 'plan' } } }
  check('Import takes them, and leaves everything else as it was', await until(() => same(settings(), wanted)), JSON.stringify(settings()))
  check('no command, folder or loosened guard came in', !/EVIL|bypass/.test(readFileSync(stateFile, 'utf8')))
  const benches = () => read(stateFile).workbenches.map((w) => [w.name, w.color, w.group ?? null])
  check('the workbench is added, and those here stay', same(benches(), [['Main', 'orange', null], ['Shop', 'violet', 'Clients'], ['Blog', 'green', 'Writing']]), JSON.stringify(benches()))
  check('the app looks as the file says at once', await page.evaluate(() => document.documentElement.dataset.theme) === 'dark')
  check('the settings before are kept, and it says where', (await dialog.locator('.settings-import-path').innerText()) === copyFile && !/PRIVATE/i.test(readFileSync(copyFile, 'utf8')))
  await captureWindow(app, join(shotsDir, 'settings-file-done.png'))
  await dialog.getByRole('button', { name: 'Close' }).click()

  // The way back, with the words in Japanese by then.
  const kept = readFileSync(copyFile, 'utf8')
  await openWith('japanese.json', { ...file, settings: { language: 'ja' }, workbenches: [] })
  await dialog.locator('footer .primary').click()
  await page.locator('html[lang=ja]').waitFor({ state: 'attached' })
  await dialog.locator('footer .primary').click()
  await openWith('kept.json', kept)
  await dialog.waitFor()
  await captureWindow(app, join(shotsDir, 'settings-file-import-ja.png'))
  await dialog.locator('footer .primary').click()
  check('importing the copy puts the settings back', await until(() => same(settings(), before)), JSON.stringify(settings()))
  check('and removes no workbench', benches().length === 3)
} finally {
  check('the app closes by itself', await closeApp(app, 'the app'))
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
