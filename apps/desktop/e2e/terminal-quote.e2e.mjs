// End-to-end check of "Add to chat" beside text selected in a terminal: it is offered while
// something is selected (and a chat has been used in the workbench), quotes the text into that
// chat's box without sending it, takes the view there, and goes with the selection. Without a chat
// in the workbench nothing is offered. Drives a build of the app with Playwright, whose mouse moves
// on the page only.
//
//   pnpm build && node e2e/terminal-quote.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. The terminal is a shell; the chat is a stand-in agent.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)
const standIn = join(userData, 'waiting-agent.mjs')
writeFileSync(standIn, "process.stdout.write('stand-in agent ready\\r\\n'); process.stdin.resume()\n")

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 15_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test().catch(() => false)) return true
    await sleep(200)
  }
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_chat', vendor: 'claude', view: 'chat', cwd: work, title: 'The chat', createdAt: 1 },
      { id: 's_shell', vendor: 'shell', cwd: work, title: 'The shell', createdAt: 2 },
      { id: 's_lone', vendor: 'shell', cwd: work, title: 'Alone', createdAt: 3 },
    ],
    workbenches: [
      { id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_chat', tabs: ['s_chat', 's_shell'] } },
      { id: 'wb_lone', name: 'Lone', layout: { kind: 'pane', id: 'p_lone', sessionId: 's_lone' } },
    ],
    activeWorkbenchId: 'wb',
    settings: { commands: { claude: `node '${standIn}'` } },
  }),
)
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude') } })
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  const offer = page.locator('.quote-selection-fixed')
  const box = page.locator('.chat[data-session-id="s_chat"] .composer-box textarea')
  await box.waitFor({ timeout: 20_000 })
  // The chat was shown first, so it is the one last used in this workbench.
  await page.locator('.pane .tab', { hasText: 'The shell' }).click()
  const shown = page.locator('.pane .pane-body:not(.hidden) .xterm').first()
  await shown.waitFor({ timeout: 20_000 })
  const rows = () => page.evaluate(() => document.querySelector('.pane .pane-body:not(.hidden) .xterm-rows')?.textContent ?? '')
  await until(async () => /\S/.test(await rows()), 20_000)
  await sleep(1500)
  await shown.click()
  // The command shows "$(6*7)" and its output "42", so only the output line is the one selected.
  await page.keyboard.type(process.platform === 'win32' ? 'Write-Output "result $(6*7) ok"' : 'echo "result $((6*7)) ok"')
  await page.keyboard.press('Enter')
  check('the output is shown', await until(async () => /result 42 ok/.test(await rows())), (await rows()).slice(-120))
  check('nothing is offered while nothing is selected', (await offer.count()) === 0)

  // Triple click on the row, by where it is: the rows are redrawn as output arrives, so a locator never finds one still.
  const tripleClickRow = async (word) => {
    const at = await page.evaluate((w) => {
      const rows = [...document.querySelectorAll('.pane .pane-body:not(.hidden) .xterm-rows > div')].filter((r) => r.textContent.includes(w))
      const r = rows[rows.length - 1]?.getBoundingClientRect()
      return r ? { x: r.left + 20, y: r.top + r.height / 2 } : null
    }, word)
    if (!at) throw new Error(`No row shows "${word}"`)
    await page.mouse.click(at.x, at.y, { clickCount: 3 })
  }
  await tripleClickRow('result 42 ok')
  check('text selected in the terminal offers Add to chat', await offer.waitFor({ timeout: 5_000 }).then(() => true, () => false))
  await offer.click()
  check('the quote is put in the chat box, unsent, and the chat is shown', await until(async () => (await box.inputValue()) === '> result 42 ok\n\n'), JSON.stringify(await box.inputValue().catch(() => null)))
  check('and the offer goes', await offer.waitFor({ state: 'detached', timeout: 3_000 }).then(() => true, () => false))

  // Back in the terminal, the selection was cleared: nothing is offered.
  await page.locator('.pane .tab', { hasText: 'The shell' }).click()
  await sleep(500)
  check('the cleared selection offers nothing', (await offer.count()) === 0)

  // A selection from the screen's first row to its last has no room above or below: the offer is in a corner.
  const screenBox = await page.locator('.pane .pane-body:not(.hidden) .xterm-screen').first().boundingBox()
  await page.mouse.move(screenBox.x + 2, screenBox.y + 2)
  await page.mouse.down()
  await page.mouse.move(screenBox.x + screenBox.width - 4, screenBox.y + screenBox.height - 4, { steps: 8 })
  await page.mouse.up()
  const corner = await offer.waitFor({ timeout: 5_000 }).then(() => true, () => false)
  const inView = corner && (await offer.boundingBox().then((b) => b && b.y >= screenBox.y && b.y + b.height <= screenBox.y + screenBox.height + 1))
  check('a selection over the whole screen still offers Add to chat, inside the terminal', inView)
  // Typing clears the selection: the offer goes.
  await page.keyboard.type('x')
  check('and goes with the selection', await offer.waitFor({ state: 'detached', timeout: 3_000 }).then(() => true, () => false))

  // A workbench with no chat in it has nowhere to quote to.
  await page.locator('.workbench', { hasText: 'Lone' }).click()
  const lone = page.locator('.pane .pane-body:not(.hidden) .xterm').first()
  await lone.waitFor({ timeout: 20_000 })
  await sleep(1500)
  await lone.click()
  await page.keyboard.type(process.platform === 'win32' ? 'Write-Output "alone $(6*7) here"' : 'echo "alone $((6*7)) here"')
  await page.keyboard.press('Enter')
  await until(async () => /alone 42 here/.test(await rows()))
  await tripleClickRow('alone 42 here')
  await sleep(800)
  check('with no chat in the workbench, nothing is offered', (await offer.count()) === 0)
} finally {
  await app.close().catch(() => {})
  await sleep(1000)
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
