// A row opened while the chat is at its end stays where it was pressed, and what it opens to reads on below
// it; while a reply is being written, the chat goes on following its end.
//
//   pnpm build && node e2e/chat-open-row.e2e.mjs
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { claudeThatWaits } from './claudeThatWaits.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const id = '22222222-3333-4444-8555-666666666666'
let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}

const data = tempFolder()
const work = join(data, 'work')
const config = join(data, 'claude-config')
const dir = join(config, 'projects', 'e2e-project')
mkdirSync(work, { recursive: true })
mkdirSync(dir, { recursive: true })
const lines = []
const line = (o) => lines.push(JSON.stringify({ sessionId: id, ...o }))
for (let i = 0; i < 12; i++) {
  line({ type: 'user', uuid: `u${i}`, message: { role: 'user', content: `Question ${i}` } })
  for (let k = 0; k < 6; k++) {
    line({ type: 'assistant', uuid: `s${i}-${k}`, message: { content: [{ type: 'text', text: `Step ${k} of turn ${i}.` }, { type: 'tool_use', id: `t${i}-${k}`, name: 'Bash', input: { command: `ls part${k}` } }] } })
    line({ type: 'user', uuid: `r${i}-${k}`, message: { content: [{ type: 'tool_result', tool_use_id: `t${i}-${k}`, content: 'ok' }] } })
  }
  line({ type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'text', text: `Answer ${i}.\n\n${Array.from({ length: 6 }, (_, n) => `- Detail ${n}.`).join('\n')}` }] } })
}
writeFileSync(join(dir, `${id}.jsonl`), lines.join('\n') + '\n')
const script = join(data, 'agent.mjs')
writeFileSync(script, claudeThatWaits)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [{ id: 's', vendor: 'claude', cwd: work, title: 'Chat', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: id, chosenPermission: 'default', launch: { permission: 'default' } }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's' } }], activeWorkbenchId: 'wb',
  settings: { commands: { claude: `node '${script}'` } },
}))
const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: {
  ...process.env, CLAUDE_CONFIG_DIR: config, OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '',
} })
try {
  const page = await app.firstWindow()
  const list = page.locator('.pane .chat .chat-list')
  await page.getByText('Answer 11.', { exact: false }).first().waitFor({ timeout: 40_000 })
  await page.waitForTimeout(1000)
  const fromEnd = () => list.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))
  const rows = page.locator('.pane .chat details > summary', { hasText: '12 steps' })
  const top = (row) => row.evaluate((el) => Math.round(el.getBoundingClientRect().top - el.closest('.chat-list').getBoundingClientRect().top))
  const latest = page.locator('.pane .chat-latest')

  const row = rows.last()
  const before = await top(row)
  await row.click()
  await page.waitForTimeout(800)
  check('a row opened at the end stays where it was pressed', Math.abs((await top(row)) - before) <= 2, `${before} -> ${await top(row)}`)
  check('the end is left, with the button back to it', (await fromEnd()) > 100 && (await latest.isVisible()), String(await fromEnd()))
  await row.click()
  await page.waitForTimeout(500)
  await latest.click({ timeout: 1000 }).catch(() => {})
  await page.waitForTimeout(500)
  check('back at the end', (await fromEnd()) < 2, String(await fromEnd()))

  // While a reply is on its way the chat goes on following its end.
  const box = page.locator('.composer textarea')
  await box.fill('wait for it')
  await box.press('Enter')
  await page.getByRole('button', { name: 'Stop', exact: true }).waitFor({ timeout: 20_000 })
  await page.waitForTimeout(800)
  const during = rows.last()
  await during.click()
  await page.waitForTimeout(800)
  check('opened while a reply is written, the end is still followed', (await fromEnd()) < 2, String(await fromEnd()))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
