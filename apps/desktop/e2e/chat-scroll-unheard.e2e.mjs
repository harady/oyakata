// The page hears of a scroll at the next frame. A line that comes in before that does not take the view
// back to where it was being read.
//
//   pnpm build && node e2e/chat-scroll-unheard.e2e.mjs
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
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
const file = join(dir, `${id}.jsonl`)
const lines = []
for (let i = 0; i < 90; i++) {
  lines.push(JSON.stringify({ sessionId: id, type: 'user', uuid: `u${i}`, message: { role: 'user', content: `Question ${i}` } }))
  lines.push(JSON.stringify({ sessionId: id, type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'text', text: `Answer ${i}.` }] } }))
}
writeFileSync(file, lines.join('\n') + '\n')
const script = join(data, 'agent.mjs')
writeFileSync(script, `if (process.argv.includes('--version')) { console.log('2.1.337 (Claude Code)'); process.exit(0) }
process.stdin.resume()
`)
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
  await page.getByText('Answer 89.', { exact: true }).waitFor({ timeout: 40_000 })
  await page.waitForTimeout(1000)
  // Reading above the end.
  await list.hover()
  await page.mouse.wheel(0, -900)
  await page.waitForTimeout(800)
  // Scroll events held back, as while no frame has been drawn since the scroll.
  await page.evaluate(() => {
    window.holdScroll = (e) => e.stopImmediatePropagation()
    window.addEventListener('scroll', window.holdScroll, true)
  })
  const put = await list.evaluate((el) => {
    el.scrollTop += 300
    return Math.round(el.scrollTop)
  })
  appendFileSync(file, JSON.stringify({ sessionId: id, type: 'assistant', uuid: 'later', message: { content: [{ type: 'text', text: 'A line that came in.' }] } }) + '\n')
  await page.waitForTimeout(2500)
  const after = await list.evaluate((el) => Math.round(el.scrollTop))
  check('a line coming in before a scroll is heard of leaves the view where it was put', Math.abs(after - put) <= 2, `${put} -> ${after}`)
  // Heard of now.
  await list.evaluate((el) => {
    window.removeEventListener('scroll', window.holdScroll, true)
    el.dispatchEvent(new Event('scroll'))
  })
  await page.waitForTimeout(800)
  const drawn = await list.evaluate((el) => {
    const view = el.getBoundingClientRect()
    return [...el.querySelectorAll('.md, .chat-user')].filter((row) => { const b = row.getBoundingClientRect(); return b.bottom > view.top && b.top < view.bottom }).length
  })
  check('and the rows there are drawn once it is', drawn > 3, String(drawn))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
