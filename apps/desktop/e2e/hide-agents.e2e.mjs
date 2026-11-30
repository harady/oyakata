// End-to-end check of leaving an agent out of the new session list: one left out in the settings
// is not listed on the New session page, and put back from its row in Settings › Agents, it is.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/hide-agents.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. Every agent's command is one not installed, so the settings
// screen runs no agent's program.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const missing = (name) => `${name}-not-installed-here`
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: {
      commands: { claude: missing('claude'), codex: missing('codex'), grok: missing('grok'), antigravity: missing('agy') },
      hiddenAgents: ['codex'],
    },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 10_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test().catch(() => false)) return true
    await sleep(150)
  }
  return false
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).settings ?? {}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow()
  await page.getByRole('button', { name: '＋ New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  const listed = () => draft.locator('[role=radiogroup][aria-label="Agent"] .pi-label').allInnerTexts()
  check('an agent left out in the settings is not listed', await until(async () => (await listed()).includes('Claude') && !(await listed()).includes('Codex')), (await listed()).join(','))
  check('the others and the shell still are', (await listed()).at(-1) === 'Shell' && (await listed()).includes('Claude'), (await listed()).join(','))

  await page.getByRole('button', { name: 'Settings' }).click()
  await page.waitForSelector('.modal')
  await page.locator('.settings-nav').getByRole('button', { name: 'Agents' }).click()
  const row = page.locator('.agent-row', { hasText: /codex/i }).first()
  const box = row.getByRole('checkbox', { name: 'In the new session list' })
  check('its row in Settings says it is left out', await until(async () => !(await box.isChecked())))
  check('the others say they are listed', await page.locator('.agent-row', { hasText: /claude/i }).first().getByRole('checkbox', { name: 'In the new session list' }).isChecked())
  await box.check()
  check('put back, it is no longer kept as left out', await until(async () => !('hiddenAgents' in saved())), JSON.stringify(saved().hiddenAgents))
  await page.keyboard.press('Escape')
  check('and the New session page lists it again', await until(async () => (await listed()).includes('Codex')), (await listed()).join(','))
} finally {
  await app.close()
  await sleep(1000)
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
