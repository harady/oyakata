// End-to-end check that each session's hooks speak only for that session. Two
// stand-in Codex sessions run side by side; the test posts to the first one's
// hook address (read from the relay the app gave it), as a process in that
// session could. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs, with a temporary CODEX_HOME.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const userData = tempFolder()
const codexHome = join(userData, 'codex-home')
mkdirSync(codexHome, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// A stand-in Codex that only says it is ready; the app's sign-in check (`login status`) ends at once.
const fake = join(userData, 'fake-codex.mjs')
writeFileSync(
  fake,
  `if (process.argv.includes('login')) { process.stdout.write('Logged in\\n'); process.exit(0) }\nprocess.stdout.write('stand-in codex ready\\r\\n')\nsetInterval(() => {}, 1 << 30)\n`,
)
const A_CONVERSATION = '019a0000-aaaa-7222-8333-444455556666'
const B_CONVERSATION = '019a0000-bbbb-7222-8333-444455556666'
const codex = (id, title, vendorSessionId) => ({ id, vendor: 'codex', cwd: repo, title, createdAt: Date.now(), vendorSessionId })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [codex('s_a', 'Alpha', A_CONVERSATION), codex('s_b', 'Bravo', B_CONVERSATION)],
    workbenches: [
      {
        id: 'wb_main',
        name: 'Main',
        layout: {
          kind: 'split',
          id: 'sp_1',
          direction: 'row',
          sizes: [0.5, 0.5],
          children: [
            { kind: 'pane', id: 'p_a', sessionId: 's_a' },
            { kind: 'pane', id: 'p_b', sessionId: 's_b' },
          ],
        },
      },
    ],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { codex: `node '${fake}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CODEX_HOME: codexHome },
})
const page = await app.firstWindow()
const statusOf = (title) => page.locator('.s-title', { hasText: title }).locator('xpath=..').locator('.status').getAttribute('class')
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

try {
  await page.waitForFunction(() => document.querySelectorAll('.pane .xterm-rows').length === 2 && [...document.querySelectorAll('.pane .xterm-rows')].every((r) => r.textContent.includes('stand-in codex ready')), null, { timeout: 30_000 })
  // Session A's hook address, from the relay the app wrote for it.
  const relayFile = join(userData, 'session-hooks', 's_a', process.platform === 'win32' ? 'codex-hook.cmd' : 'codex-hook.sh')
  const relay = (readFileSync(relayFile, 'utf8') + (existsSync(relayFile.replace(/[.](sh|cmd)$/, '.curl')) ? readFileSync(relayFile.replace(/[.](sh|cmd)$/, '.curl'), 'utf8') : ''))
  const hookA = /(http:\/\/127\.0\.0\.1:[^"' \r\n]+)/.exec(relay)?.[1] ?? ''
  check('a session’s hook address carries a token for its own ID', /\/hook\/[0-9a-f]{64}\?session=s_a$/.test(hookA), hookA)

  // With A's token, a body naming B's conversation still reports for A.
  await post(hookA, { hook_event_name: 'UserPromptSubmit', session_id: B_CONVERSATION })
  await page.waitForTimeout(800)
  check('a hook body naming another conversation still reports for its own session', (await statusOf('Alpha'))?.includes('st-working'), await statusOf('Alpha'))
  check('and the other session is left alone', !(await statusOf('Bravo'))?.includes('st-working'), await statusOf('Bravo'))

  // A's hook token is for hooks only, and for A only.
  check('the hook token does not work for the command', (await post(hookA.replace('/hook/', '/cli/'), { args: ['help'] })).status === 404)
  check('nor for the status line', (await post(hookA.replace('/hook/', '/usage/'), {})).status === 404)
  check('nor in the name of another session', (await post(hookA.replace('session=s_a', 'session=s_b'), { hook_event_name: 'UserPromptSubmit' })).status === 404)
  await page.waitForTimeout(500)
  check('so the other session is still left alone', !(await statusOf('Bravo'))?.includes('st-working'), await statusOf('Bravo'))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
