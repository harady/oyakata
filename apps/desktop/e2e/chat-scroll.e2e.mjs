// End-to-end check of a long conversation in the chat: only its end is on the page, older parts
// come in as the person scrolls up, the view keeps to what is being read, and a button brings it
// back to the latest. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs, with a stand-in agent and a conversation written for the test.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = mkdtempSync(join(tmpdir(), 'oyakata-e2e-'))
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const claudeConfig = join(userData, 'claude-config')
const project = join(claudeConfig, 'projects', 'e2e-project')
mkdirSync(project, { recursive: true })
const work = join(userData, 'work')
mkdirSync(work)
const fake = join(userData, 'fake-agent.mjs')
writeFileSync(fake, "process.stdout.write('stand-in agent ready\\r\\n> ')\nprocess.stdin.resume()\n")
const ID = '00000000-0000-4000-8000-000000000001'
const transcript = join(project, `${ID}.jsonl`)
// 300 questions and answers: far more than is kept on the page.
const TURNS = 300
const line = (o) => JSON.stringify(o) + '\n'
let text = ''
for (let t = 0; t < TURNS; t++) {
  text += line({ type: 'user', uuid: `u${t}`, message: { role: 'user', content: `Question ${t}` } })
  text += line({ type: 'assistant', uuid: `a${t}`, message: { content: [{ type: 'text', text: `Answer ${t}.\n\nA second paragraph, so that each answer takes some room on the page.` }] } })
}
writeFileSync(transcript, text)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_long', vendor: 'claude', cwd: work, title: 'Long', createdAt: 1, vendorSessionId: ID, view: 'chat' }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_long' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${fake}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 10000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(100)) if (await fn()) return true
  return false
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeConfig } })
const page = await app.firstWindow()
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}

try {
  const list = page.locator('.chat-list')
  await list.getByText(`Answer ${TURNS - 1}.`).waitFor({ timeout: 30000 })
  const onPage = () => page.evaluate(() => document.querySelector('.chat-list').children.length)
  const scroll = (to) =>
    page.evaluate((to) => {
      const el = document.querySelector('.chat-list')
      el.scrollTop = to === 'top' ? 0 : to === 'end' ? el.scrollHeight : el.scrollTop + to
      el.dispatchEvent(new Event('scroll'))
    }, to)
  const atEnd = () => page.evaluate(() => {
    const el = document.querySelector('.chat-list')
    return el.scrollHeight - el.scrollTop - el.clientHeight < 60
  })
  // The block at the top of the view: its text and how far down the view it starts.
  const topBlock = () =>
    page.evaluate(() => {
      const el = document.querySelector('.chat-list')
      for (const c of el.children) if (c.offsetTop + c.offsetHeight > el.scrollTop) return { text: c.textContent.slice(0, 40), top: Math.round(c.offsetTop - el.scrollTop) }
      return null
    })
  const button = page.getByRole('button', { name: 'Jump to the latest' })

  check('a long conversation opens at its end', await atEnd())
  const kept = await onPage()
  check('with only its end on the page', kept <= 90 && kept >= 40, String(kept))
  check('and no button to the latest while at it', (await button.count()) === 0)
  const box = page.locator('.chat').getByRole('textbox')
  await box.click()
  await box.pressSequentially('half a thought')

  // Up to the top of what is on the page: the blocks before come in, and the view stays on what was read.
  await scroll('top')
  await page.waitForTimeout(300)
  check('scrolled up, a button to the latest shows', await button.isVisible())
  const before = await topBlock()
  await until(page, async () => (await onPage()) > kept)
  check('the blocks before come in near the top', (await onPage()) > kept, `${kept} → ${await onPage()}`)
  const after = await page.evaluate((t) => {
    const el = document.querySelector('.chat-list')
    for (const c of el.children) if (c.textContent.startsWith(t)) return Math.round(c.offsetTop - el.scrollTop)
    return null
  }, before.text)
  check('and the view stays on the block that was being read', after !== null && Math.abs(after - before.top) <= 2, `${before.top} → ${after}`)
  await shot('chat-scroll-1-reading.png')

  // New messages while reading above: the view does not move.
  await scroll(400)
  await page.waitForTimeout(200)
  const reading = await topBlock()
  appendFileSync(transcript, line({ type: 'assistant', uuid: 'new1', message: { content: [{ type: 'text', text: 'A new answer arrives.' }] } }))
  await list.getByText('A new answer arrives.').waitFor({ timeout: 10000 })
  await page.waitForTimeout(200)
  const still = await topBlock()
  check('a new message does not move the view while reading above', still?.text === reading?.text && Math.abs(still.top - reading.top) <= 2, `${JSON.stringify(reading)} → ${JSON.stringify(still)}`)
  check('nor bring the button away', await button.isVisible())

  // The button: back to the latest, following again, the keyboard left in the box.
  await button.click()
  check('the button brings the view back to the latest', await until(page, atEnd))
  check('and goes', await until(page, async () => (await button.count()) === 0))
  check('the older blocks leave the page again', await until(page, async () => (await onPage()) <= kept + 1), String(await onPage()))
  check('the keyboard stays in the message box, with what was typed', await page.evaluate(() => document.activeElement?.tagName === 'TEXTAREA') && (await box.inputValue()) === 'half a thought')
  appendFileSync(transcript, line({ type: 'assistant', uuid: 'new2', message: { content: [{ type: 'text', text: 'Followed again.' }] } }))
  await list.getByText('Followed again.').waitFor({ timeout: 10000 })
  check('and new messages are followed again', await until(page, atEnd))

  // Scrolling all the way down by hand follows again too.
  await scroll(-1500)
  await page.waitForTimeout(200)
  await scroll('end')
  check('scrolled back to the end by hand, the button goes', await until(page, async () => (await button.count()) === 0))

  // A message of the person's own brings the view back from reading above.
  await scroll(-1500)
  await page.waitForTimeout(200)
  check('scrolled up again', !(await atEnd()))
  await box.fill('my own message')
  await box.press('Enter')
  check('a message of one’s own brings the view back to the latest', await until(page, atEnd))
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
