// A web address ends where the Japanese text after it begins (it is written without spaces), in a chat
// and in a terminal.
//
//   pnpm build && node e2e/wide-addresses.e2e.mjs
//
// No real agent is started. Hidden like layout.e2e.mjs.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const cwd = join(userData, 'project')
const config = join(userData, 'claude')
const id = 'bfc7beec-c168-45c9-8ffc-135c29efffcb'
const logs = join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(logs, { recursive: true })
mkdirSync(cwd, { recursive: true })
// Each line, and what of it is the address.
const lines = [
  ['先にhttp://localhost:3000を開いてください', 'http://localhost:3000'],
  ['説明（https://example.com/docs）です', 'https://example.com/docs'],
  ['次は https://example.com/a/を見て', 'https://example.com/a/'],
  // Japanese that is part of the address.
  ['記事は https://example.com/wiki/日本 です', 'https://example.com/wiki/日本'],
]
const messages = [
  { role: 'user', text: 'Name some files' },
  { role: 'assistant', text: lines.map(([text]) => text).join('\n\n') },
]
writeFileSync(join(logs, id + '.jsonl'), messages.map(({ role, text }, i) => JSON.stringify({
  type: role, uuid: 'r' + i, sessionId: id, cwd, message: { role, content: [{ type: 'text', text }] },
})).join('\n') + '\n')
const agent = join(userData, 'agent.mjs')
writeFileSync(agent, 'process.stdin.resume()\n')
const shell = join(userData, 'shell.mjs')
writeFileSync(shell, 'process.stdout.write(' + JSON.stringify(lines.map(([text]) => text + '\r\n').join('')) + ')\nprocess.stdin.resume()\n')
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [
    { id: 's_chat', vendor: 'claude', cwd, title: 'Chat fixture', createdAt: 1, view: 'chat', vendorSessionId: id },
    { id: 's_shell', vendor: 'shell', cwd, title: 'Shell fixture', createdAt: 2 },
  ],
  workbenches: [
    { id: 'wb_chat', name: 'Chat desk', layout: { kind: 'pane', id: 'p_chat', sessionId: 's_chat' } },
    { id: 'wb_shell', name: 'Shell desk', layout: { kind: 'pane', id: 'p_shell', sessionId: 's_shell' } },
  ],
  activeWorkbenchId: 'wb_chat',
  settings: { commands: { claude: "node '" + agent + "'" }, shell: '"' + process.execPath + '" "' + shell + '"' },
}))
const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: config },
})
const failures = []
const check = (name, said, wanted) => {
  const ok = JSON.stringify(said) === JSON.stringify(wanted)
  if (!ok) failures.push(name)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ': ' + JSON.stringify(said) + ', not ' + JSON.stringify(wanted)))
}
try {
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1600, height: 900 }).catch(() => {})
  await page.locator('.md p', { hasText: lines.at(-1)[0] }).waitFor({ timeout: 30_000 })
  const wanted = lines.map(([, link]) => [[link, encodeURI(link)]])
  const inChat = () => page.locator('.md p').evaluateAll((ps) => ps.map((p) => [...p.querySelectorAll('a')].map((link) => [link.textContent, link.getAttribute('href')])))
  let said
  for (const end = Date.now() + 10_000; Date.now() < end && JSON.stringify(said) !== JSON.stringify(wanted); await page.waitForTimeout(200)) said = (await inChat()).slice(-wanted.length)
  check('in the chat, the address is a link and the words around it are not', said, wanted)
  const words = await page.locator('.md p').evaluateAll((ps) => ps.map((p) => p.textContent))
  check('and no word of the message is lost', words.slice(-wanted.length), lines.map(([text]) => text))

  await page.locator('.workbench', { hasText: 'Shell desk' }).click()
  const host = page.locator('.pane .term-host[title], .pane .term-host').first()
  for (const [text, link] of lines) {
    const address = decodeURI(link)
    const row = page.locator('.pane .xterm-rows > div', { hasText: text.slice(-6) }).first()
    await row.waitFor({ timeout: 20_000 })
    // The pane grows into its place as its workbench opens: a letter measured on the way is beside where it ends up.
    await page.evaluate(() => Promise.allSettled(document.getAnimations()
      .filter((moving) => moving.playState === 'running' && Number.isFinite(moving.effect?.getComputedTiming().endTime)).map((moving) => moving.finished)))
    // The middle of a character of the row, by where it is in the text.
    const at = (index) => row.evaluate((el, index) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(), left = index; node; left -= node.length, node = walker.nextNode()) {
        if (left >= node.length) continue
        const range = document.createRange()
        range.setStart(node, left)
        range.setEnd(node, left + 1)
        const box = range.getBoundingClientRect()
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      }
      return null
    }, index)
    const linkAt = async (index, ms) => {
      const point = await at(index)
      assert.ok(point)
      await page.mouse.move(point.x, point.y + 200)
      await page.mouse.move(point.x, point.y, { steps: 5 })
      for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(100)) if ((await host.getAttribute('title'))?.endsWith('\n' + address)) return true
      return false
    }
    const start = text.indexOf(link)
    // Where a link would end is told by its address, so the first character says it all; the one after it is no link.
    check('in the terminal, only the address is a link (' + text + ')', [await linkAt(start + 2, 4000), await linkAt(start + link.length, 800)], [true, false])
  }
} finally {
  await app.close().catch(() => {})
}
console.log(failures.length ? failures.length + ' failed' : 'all passed')
process.exit(failures.length ? 1 : 0)
