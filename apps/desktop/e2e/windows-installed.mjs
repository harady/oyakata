import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'
const { CHECK_ROOT: root, LOCALAPPDATA, OYAKATA_USER_DATA: data } = process.env
const exe = join(LOCALAPPDATA, 'Programs', 'oyakata', 'Oyakata.exe')
const work = join(root, 'sample'); const shots = join(root, 'shots'); mkdirSync(shots); mkdirSync(data, { recursive: true })
if (spawnSyncHidden(join(root, 'setup.exe'), ['/S'], { stdio: 'ignore', timeout: 180000 }).status !== 0) throw Error('install')
writeFileSync(join(data, 'state.json'), JSON.stringify({ version: 2, chosenPermissions: true, sessions: [], workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'wb',
  settings: { trustedFolders: [work], commands: { claude: `node "${join(import.meta.dirname, 'walk-stand-in.mjs')}"` } } }))
const port = 23456
const app = spawnHidden(exe, ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'], { cwd: root, stdio: ['ignore', 'ignore', 'pipe'],
  env: { ...process.env, WALK_DATA: root, WALK_WORK: work, CLAUDE_CONFIG_DIR: join(root, 'claude-home'), OYAKATA_MOBILE_PORT: String(port),
    OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }) } })
let log = ''; app.stderr.on('data', (c) => { log = (log + c).slice(-16384) })
const until = async (fn, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(200)) if (await Promise.resolve().then(fn).catch(() => false)) return true; return false }
const dbg = () => log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1]
await until(dbg, 40000)
const cdp = await chromium.connectOverCDP('http://127.0.0.1:' + dbg())
let page
await until(() => (page = cdp.contexts()[0].pages().find((p) => !/^$|^about:blank$|\/previous\.html$/.test(p.url()))))
page.setDefaultTimeout(15000)
const edge = await chromium.launch({ channel: 'msedge', headless: true })
const phone = await (await edge.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage()
phone.setDefaultTimeout(15000)
const heard = () => existsSync(join(root, 'heard.log')) ? readFileSync(join(root, 'heard.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []
const bodyText = async (p) => (await p.locator('body').innerText()).replace(/\n+/g, ' / ').slice(0, 1500)
let n = 0, failed = 0
const step = async (name, fn) => {
  n++
  let ok = true, said = ''
  try { said = (await fn()) ?? '' } catch (e) { ok = false; failed++; said = String(e.message ?? e).split('\n').slice(0, 4).join(' ') }
  console.log(`${ok ? 'PASS' : 'FAIL'} ${n}. ${name}${said ? ` — ${said}` : ''}`)
  if (!ok) console.log('  screen:', await bodyText(page).catch(() => ''), '\n  phone:', await bodyText(phone).catch(() => ''))
  await page.screenshot({ path: join(shots, `${n}-pc.png`), timeout: 8000 }).catch(() => {})
  if (phone.url() !== 'about:blank') await phone.screenshot({ path: join(shots, `${n}-phone.png`) }).catch(() => {})
}
const need = async (fn, ms, why) => { if (!(await until(fn, ms))) throw Error(why) }
try {
  await page.locator('.sidebar').waitFor()
  await step('New bot in the Bots group opens the dialog', async () => { await page.locator('.side-section.bots .bots-new').click(); await page.locator('dialog.create-bot').waitFor() })
  const dialog = page.locator('dialog.create-bot')
  await step('Start from → Docs keeper fills in Name and Role', async () => {
    await dialog.locator('.template-chip').click(); await dialog.locator('.options-menu .mi-label', { hasText: 'Docs keeper' }).click()
    await need(async () => (await dialog.getByLabel('Name').inputValue()) === 'Docs keeper', 5000, 'name not filled')
    return `dialog: ${(await dialog.innerText()).replace(/\n+/g, ' / ').slice(0, 700)}`
  })
  await step('Create makes the bot', async () => { await dialog.locator('footer button.primary').click(); await dialog.waitFor({ state: 'detached' }); await page.locator('.side-section.bots button.workbench.bot', { hasText: 'Docs keeper' }).waitFor(); return bodyText(page) })
  await step('Settings → Phone → Open, Serve, Show a pairing code', async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click()
    const modal = page.locator('.modal.settings')
    await modal.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()
    await modal.getByRole('checkbox', { name: 'Open Oyakata on the phone' }).check()
    await modal.getByRole('button', { name: 'Serve over Tailscale' }).click()
    await modal.getByRole('button', { name: 'Show a pairing code' }).click()
    const text = await modal.locator('.mobile-qr').getAttribute('data-text')
    await phone.goto(`http://127.0.0.1:${port}/#${text.split('#')[1]}`)
    await phone.locator('.phone-sessions, .phone-session').first().waitFor()
    return `phone: ${await bodyText(phone)}`
  })
  await step('(settings closed)', async () => { await page.keyboard.press('Escape'); await page.locator('.modal.settings').waitFor({ state: 'detached' }) })
  await step('Scheduled → New task → the bot under Bots', async () => {
    await page.locator('button.side-nav', { hasText: 'Scheduled' }).click()
    const first = await bodyText(page.locator('.pane').last().page())
    await page.getByRole('button', { name: 'New task' }).first().click()
    const agent = page.locator('.scheduled-edit select').first()
    const options = await agent.locator('option').allInnerTexts()
    await agent.selectOption({ label: 'Docs keeper' })
    return `agents: ${options.join(', ')} | empty page: ${first.slice(-500)}`
  })
  await step('What to do, When (cron, each minute), Save', async () => {
    await page.locator('.scheduled-edit textarea').first().fill('Check the docs')
    await page.locator('select[aria-label="How often"]').selectOption('cron')
    await page.getByRole('textbox', { name: 'Cron line' }).fill('* * * * *')
    const form = (await page.locator('.scheduled-edit').innerText()).replace(/\n+/g, ' / ')
    await page.locator('.scheduled-actions button', { hasText: 'Save' }).click()
    await need(() => JSON.parse(readFileSync(join(data, 'scheduled-tasks.json'), 'utf8')).tasks.length === 1, 8000, 'not saved')
    return form.slice(0, 900)
  })
  await step('The schedule wakes the bot by itself', async () => {
    const from = Date.now()
    await need(() => heard().some((h) => h.heard?.includes('Check the docs')), 200000, 'the bot was not woken: ' + JSON.stringify(heard()).slice(0, 800))
    const said = JSON.stringify(heard().find((h) => h.heard?.includes('Check the docs')).heard)
    // Once is enough: paused, so that a second run does not mix in.
    await page.getByRole('button', { name: 'Pause task' }).click({ timeout: 5000 })
    return `after ${Math.round((Date.now() - from) / 1000)} s: ${said.slice(0, 600)}`
  })
  await step('The bot asks another session (oyakata session new --report)', async () => { await need(() => heard().some((h) => 'asked' in h), 60000, 'no answer'); const a = heard().find((h) => 'asked' in h); if (a.code !== 0) throw Error(JSON.stringify(a)); return a.asked.trim() })
  await step('That session asks for permission', async () => { await need(() => heard().some((h) => h.heard?.includes('Write the guide')), 60000, JSON.stringify(heard()).slice(-900)) })
  await step('Your turn on the phone lists it', async () => { await phone.locator('.phone-turns').waitFor({ timeout: 30000 }); return bodyText(phone) })
  await step('Allowed on the phone', async () => {
    const allow = phone.getByRole('button', { name: 'Yes', exact: true }).first()
    if (!(await allow.isVisible().catch(() => false))) await phone.locator('.phone-turns button').first().click()
    await allow.click()
    await need(() => heard().some((h) => h.decision), 20000, 'no decision')
    return JSON.stringify(heard().find((h) => h.decision).decision)
  })
  await step('The result comes back to the bot', async () => { await need(() => heard().some((h) => h.heard?.includes('Writer') && h.heard?.includes('finished')), 260000, JSON.stringify(heard()).slice(-1500)); return JSON.stringify(heard().filter((h) => h.heard?.includes('Writer')).at(-1).heard).slice(0, 700) })
  await step('The bot’s row on the computer shows all of it', async () => { await page.locator('.side-section.bots button.workbench.bot').click(); await wait(2500); return bodyText(page) })
  await step('Looking for what the bot said, in the jump palette', async () => { await page.keyboard.press('Control+J'); await wait(600); await page.keyboard.type('Docs keeper'); await wait(1200); const said = await bodyText(page); await page.screenshot({ path: join(shots, 'palette.png') }); await page.keyboard.press('Escape'); return said.slice(-500) })
  await step('The bot’s menu', async () => { await page.locator('.side-section.bots button.workbench.bot').click({ button: 'right' }); await wait(500); const said = (await page.locator('.menu, [role="menu"]').first().innerText()).replace(/\n+/g, ' / '); await page.screenshot({ path: join(shots, 'menu.png') }); await page.keyboard.press('Escape'); return said })
  await step('The bot can be read on the phone', async () => { await phone.goBack().catch(() => {}); await wait(1500); return bodyText(phone) })
} finally {
  console.log('HEARD', JSON.stringify(heard(), null, 1).slice(0, 6000))
  await page?.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  await until(() => app.exitCode !== null, 8000)
  await edge.close(); await cdp.close().catch(() => {}); if (app.exitCode === null) app.kill()
}
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0)
