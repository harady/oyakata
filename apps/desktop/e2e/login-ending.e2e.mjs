// A Claude sign-in that ends within 3 days is told above its session, once a day; one that ends
// later, or is not named, is not. Runs hidden. No real agent is started: Claude Code is a small
// stand-in whose `auth status` names the date it is given.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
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
  const fake = join(userData, 'fake-claude.mjs')
  const status = { loggedIn: true, authMethod: 'claude.ai' }
  if (days !== null) status.loginExpiresAt = new Date(Date.now() + days * 86_400_000).toISOString()
  writeFileSync(fake, `const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.353 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(${JSON.stringify(JSON.stringify(status))}); process.exit(0) }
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
    await body(page)
  } finally {
    await closeApp(app)
  }
}

await withSignInEnding(2, async (page) => {
  const bar = page.locator('.pane .login-ending')
  await bar.waitFor({ timeout: 20_000 })
  const text = await bar.innerText()
  check('a sign-in ending in 2 days is told above the session, with its date', /Your Claude sign-in ends on .+\. Sign in again/.test(text), text)
  check('nothing of the account is shown', !/@|organization/i.test(text))
  await bar.getByRole('button', { name: 'Not now' }).click()
  check('Not now puts it away', (await bar.count()) === 0)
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
