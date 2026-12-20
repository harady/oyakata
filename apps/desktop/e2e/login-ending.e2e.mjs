// A Claude sign-in that ends within 3 days is told above its session, once a day; one that ends
// later, or is not named, is not. Runs hidden. No real agent is started: Claude Code is a small
// stand-in whose `auth status` names the date it is given.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

/** Opens a chat of the stand-in whose sign-in ends `days` from now (none: names no date), and runs `body` on it. */
async function withSignInEnding(days, body) {
  const userData = tempFolder()
  const counter = join(userData, 'auth-runs.txt')
  const fake = join(userData, 'fake-claude.mjs')
  const status = { loggedIn: true, authMethod: 'claude.ai' }
  if (days !== null) status.loginExpiresAt = new Date(Date.now() + days * 86_400_000).toISOString()
  writeFileSync(fake, `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.353 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { appendFileSync(${JSON.stringify(counter)}, 'x'); console.log(${JSON.stringify(JSON.stringify(status))}); process.exit(0) }
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
out({ type: 'system', subtype: 'init', model: 'claude-sample', permissionMode: 'default', slash_commands: [] })
process.stdin.setEncoding('utf8').on('data', (d) => {
  for (const line of d.split('\\n').filter(Boolean)) {
    const m = JSON.parse(line)
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
  }
})
`)
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_chat', vendor: 'claude', cwd: userData, title: 'Chat', createdAt: 1, view: 'chat', chatOnly: true }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_chat' } }],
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
    await page.locator('.pane .composer-box textarea').first().waitFor()
    await body(page, () => { try { return readFileSync(counter, 'utf8').length } catch { return 0 } })
  } finally {
    await closeApp(app)
  }
}

await withSignInEnding(2, async (page, runs) => {
  const bar = page.locator('.pane .login-ending')
  await bar.waitFor({ timeout: 20_000 })
  const text = await bar.innerText()
  check('a sign-in ending in 2 days is told above the session, with its date', /Your Claude sign-in ends on .+\. Sign in again/.test(text), text)
  check('nothing of the account is shown', !/@|organization/i.test(text))
  // Coming back to the window asks again at most every 30 seconds, and the bar stays while it does.
  const focus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const before = runs()
  let always = true
  for (let i = 0; i < 4; i++) {
    await focus()
    await page.waitForTimeout(400)
    always = always && (await bar.count()) === 1
  }
  await page.waitForTimeout(1500)
  check('coming back to the window asks again at most once in 30 seconds, and the bar stays in place', runs() - before <= 1 && always, `${runs() - before} runs`)
  await bar.getByRole('button', { name: 'Not now' }).click()
  check('Not now puts it away', (await bar.count()) === 0)
  const after = runs()
  for (let i = 0; i < 3; i++) await focus()
  await page.waitForTimeout(1500)
  check('and nothing is asked again once it is put away', runs() === after && (await bar.count()) === 0)
  // An app left open into the next day tells it again (what is kept is read again; nothing runs).
  await page.evaluate(() => localStorage.setItem('oyakata.loginEndingTold:', new Date(Date.now() - 86_400_000).toDateString()))
  await focus()
  check('the next day it is told again without asking', (await bar.waitFor({ timeout: 5000 }).then(() => true, () => false)) && runs() === after)
  await bar.getByRole('button', { name: 'Not now' }).click()
  await page.reload()
  await page.locator('.pane .composer-box textarea').first().waitFor()
  await page.waitForTimeout(3000)
  check('and it is not told again the same day', (await page.locator('.pane .login-ending').count()) === 0)
})

await withSignInEnding(2, async (page) => {
  const bar = page.locator('.pane .login-ending')
  await bar.waitFor({ timeout: 20_000 })
  await bar.getByRole('button', { name: 'Sign in' }).click()
  check('Sign in starts the usual sign-in in a terminal beside the chat', await page.locator('.pane .tab-title', { hasText: /^Sign in to / }).first().waitFor({ timeout: 10_000 }).then(() => true, () => false))
  check('and the bar goes', (await page.locator('.pane .login-ending').count()) === 0)
})

await withSignInEnding(10, async (page) => {
  await page.waitForTimeout(4000)
  check('a sign-in ending in 10 days is not told', (await page.locator('.pane .login-ending').count()) === 0)
})

await withSignInEnding(null, async (page) => {
  await page.waitForTimeout(4000)
  check('a check that names no date tells nothing', (await page.locator('.pane .login-ending').count()) === 0)
})

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
