// Files with Japanese in their names are links in a chat and in a terminal, and Japanese text right
// after a name (it is written without spaces) is not taken into it.
//
//   pnpm build && node e2e/wide-paths.e2e.mjs
//
// No real agent is started. Hidden like layout.e2e.mjs.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { shownKeys } from './commandKey.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const cwd = join(userData, 'project')
const config = join(userData, 'claude')
const id = 'bfc7beec-c168-45c9-8ffc-135c29efffcb'
const logs = join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(logs, { recursive: true })
const inDesktop = join(cwd, 'デスクトップ', 'a.md')
const gone = join(cwd, '書類', 'b.md')
for (const path of [join(cwd, 'docs', '設計.md'), join(cwd, 'src', 'app.md'), inDesktop]) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, 'Here it is')
}
// Each line, and what of it is a link.
const lines = [
  ['先にdocs/設計.mdを見てください', 'docs/設計.md'],
  ['変更はsrc/app.mdです', 'src/app.md'],
  [inDesktop + 'を開きます', inDesktop],
  // Not there: nothing is a link, and least of all the folder its path begins with.
  [gone + ' はありません', null],
]
const inCode = 'docs/設計.md'
const messages = [
  { role: 'user', text: 'Name some files' },
  { role: 'assistant', text: [...lines.map(([text]) => text), '次は ' + '`' + inCode + '`' + ' です'].join('\n\n') },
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
  const wanted = [...lines.map(([, link]) => (link ? [link] : [])), [inCode]]
  const inChat = () => page.locator('.md p').evaluateAll((ps) => ps.map((p) => [...p.querySelectorAll('.file-link')].map((link) => link.textContent)))
  let said
  for (const end = Date.now() + 10_000; Date.now() < end && JSON.stringify(said) !== JSON.stringify(wanted); await page.waitForTimeout(200)) said = (await inChat()).slice(-wanted.length)
  check('in the chat, the files are links and the words around them are not', said, wanted)
  const words = await page.locator('.md p').evaluateAll((ps) => ps.map((p) => p.textContent))
  // A long path wraps inside its link, which lines up as the words around it do.
  check('and a link lines up as its paragraph does', await page.locator('.md p .file-link').first().evaluate((link) => getComputedStyle(link).textAlign === getComputedStyle(link.closest('p')).textAlign), true)
  check('and no word of the message is lost', words.slice(-wanted.length, -1), lines.map(([text]) => text))

  await page.locator('.workbench', { hasText: 'Shell desk' }).click()
  const host = page.locator('.pane .term-host[title], .pane .term-host').first()
  const title = shownKeys('Ctrl+click to open')
  for (const [text, link] of lines) {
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
      for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(100)) if (await host.getAttribute('title') === title) return true
      return false
    }
    const start = link ? text.indexOf(link) : 0
    const name = 'in the terminal, ' + (link ? 'only the file is a link' : 'the folder of a file that is not there is no link') + ' (' + text.replaceAll(userData, '') + ')'
    if (link) check(name, [await linkAt(start + link.length - 1, 4000), await linkAt(start + link.length, 1000), start ? await linkAt(start - 1, 1000) : false], [true, false, false])
    else check(name, [await linkAt(5, 1500)], [false])
  }
} finally {
  await app.close().catch(() => {})
}
console.log(failures.length ? failures.length + ' failed' : 'all passed')
process.exit(failures.length ? 1 : 0)
