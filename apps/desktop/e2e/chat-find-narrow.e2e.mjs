// In a narrow pane, find in a chat keeps the box it is typed in: the count and the buttons go to a second
// line where there is no room beside it, and the match gone to is clear of the bar.
//
//   pnpm build && node e2e/chat-find-narrow.e2e.mjs
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shots = process.env.E2E_SHOTS
let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const data = tempFolder()
const work = join(data, 'work')
const config = join(data, 'claude-config')
const dir = join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(work, { recursive: true })
mkdirSync(dir, { recursive: true })
const ids = ['1', '2', '3', '4'].map((n) => `22222222-3333-4444-8555-66666666666${n}`)
for (const id of ids) {
  const lines = []
  for (let i = 0; i < 12; i++) {
    lines.push(JSON.stringify({ type: 'user', uuid: `u${i}`, message: { role: 'user', content: `Question ${i} about the server` } }))
    lines.push(JSON.stringify({ type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'text', text: `Answer ${i}.\n\n- one\n- two\n- three` }] } }))
  }
  writeFileSync(join(dir, id + '.jsonl'), lines.join('\n') + '\n')
}
const script = join(data, 'agent.mjs')
writeFileSync(script, `if (process.argv.includes('--version')) { console.log('2.1.337 (Claude Code)'); process.exit(0) }
process.stdin.resume()
`)
const pane = (i) => ({ kind: 'pane', id: 'p' + i, sessionId: 's' + i })
const split = (id, a, b) => ({ kind: 'split', id, direction: 'row', sizes: [0.5, 0.5], children: [a, b] })
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  sessions: ids.map((id, i) => ({ id: 's' + i, vendor: 'claude', cwd: work, title: 'Chat ' + i, createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: id, chosenPermission: 'default', launch: { permission: 'default' } })),
  workbenches: [{ id: 'wb', name: 'Main', layout: split('x', split('y', pane(0), pane(1)), split('z', pane(2), pane(3))) }],
  settings: { commands: { claude: `node '${script}'` } },
}))
const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: {
  ...process.env, CLAUDE_CONFIG_DIR: config, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '',
} })
try {
  const page = await app.firstWindow()
  const chat = page.locator('.pane .chat').nth(3)
  await chat.getByText('Answer 11.').first().waitFor({ timeout: 40_000 })
  const bar = chat.locator('.terminal-search')
  const input = chat.getByRole('textbox', { name: 'Find in chat' })
  const measure = () => bar.evaluate((el) => {
    const inside = (n) => n.getBoundingClientRect()
    const chat = inside(el.closest('.chat'))
    const input = inside(el.querySelector('input'))
    const current = el.closest('.chat').querySelector('[data-chat-find-current]')
    return {
      chat: Math.round(chat.width),
      input: Math.round(input.width),
      within: [...el.querySelectorAll('input, .ts-count, button')].every((c) => inside(c).left >= chat.left && inside(c).right <= chat.right),
      // Where each part stands from the pane's left edge, to see what is wider than it.
      parts: [el, ...el.querySelectorAll('input, .chat-find-tools, .ts-count, button')].map((c) => [Math.round(inside(c).left - chat.left), Math.round(inside(c).width)]),
      tops: [...el.querySelectorAll('button')].map((c) => Math.round(inside(c).top)),
      clear: !current || inside(current).top >= inside(el).bottom - 1 || inside(current).bottom <= inside(el).top,
    }
  })
  const look = async (name) => {
    await chat.locator('.composer textarea').click()
    await page.keyboard.press(command('Control+f'))
    await input.fill('Question 3')
    await page.waitForTimeout(800)
    const seen = await measure()
    if (shots) {
      const png = await app.evaluate(async ({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.webContents.invalidate(); await new Promise((r) => setTimeout(r, 300)); return (await w.webContents.capturePage()).toPNG().toString('base64') })
      writeFileSync(join(shots, name + '.png'), Buffer.from(png, 'base64'))
    }
    console.log(name, JSON.stringify(seen))
    check(`${name}: the box can be typed in and read`, seen.input >= 90, String(seen.input))
    check(`${name}: all of the bar is in the pane`, seen.within)
    check(`${name}: the match gone to is clear of the bar`, seen.clear)
    // A longer count takes more of the line.
    await input.fill('server')
    await page.waitForTimeout(800)
    const many = await measure()
    console.log(name, 'many', JSON.stringify(many))
    check(`${name}: all of the bar is in the pane with many matches`, many.within)
    // The last three parts are the buttons.
    check(`${name}: the buttons are on one line`, new Set(many.tops.slice(-3)).size === 1, JSON.stringify(many.tops))
    await input.press('Escape')
  }
  await look('narrow')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.5))
  await page.waitForTimeout(800)
  await look('narrow-zoomed')

  // With room for all of it, the bar is one line, as before.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(0.5))
  await page.waitForTimeout(800)
  await chat.locator('.composer textarea').click()
  await page.keyboard.press(command('Control+f'))
  await input.fill('Question 3')
  await page.waitForTimeout(800)
  const wide = await bar.evaluate((el) => {
    const box = el.querySelector('input').getBoundingClientRect()
    const tools = el.querySelector('.chat-find-tools').getBoundingClientRect()
    return { chat: Math.round(el.closest('.chat').getBoundingClientRect().width), input: Math.round(box.width), oneLine: tools.left >= box.right, count: Math.round(el.querySelector('.ts-count').getBoundingClientRect().width) }
  })
  console.log('wide', JSON.stringify(wide))
  check('wide: the box keeps its width', wide.input === 180, String(wide.input))
  check('wide: one line', wide.oneLine)
  check('wide: the count keeps its room', wide.count === 64, String(wide.count))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
