// Find in a chat keeps on the screen what it opened at the end, and starts at a match that is only partly
// below the view.
//
//   pnpm build && node e2e/chat-find-opened.e2e.mjs
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { claudeThatWaits } from './claudeThatWaits.mjs'
import { command } from './commandKey.mjs'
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
  line({ type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'text', text: `Answer ${i}.\n\n${Array.from({ length: 6 }, (_, n) => `- Detail ${n}.`).join('\n')}${i === 6 || i === 9 ? '\n\nThe walrus.' : ''}` }] } })
}
line({ type: 'user', uuid: 'u12', message: { role: 'user', content: 'Question 12' } })
for (let k = 0; k < 30; k++) {
  line({ type: 'assistant', uuid: `s12-${k}`, message: { content: [{ type: 'text', text: k === 0 ? 'The pelican is looked for first.' : `Step ${k} of the last turn.` }, { type: 'tool_use', id: `t12-${k}`, name: 'Bash', input: { command: `ls last${k}` } }] } })
  line({ type: 'user', uuid: `r12-${k}`, message: { content: [{ type: 'tool_result', tool_use_id: `t12-${k}`, content: 'ok' }] } })
}
line({ type: 'assistant', uuid: 'a12', message: { content: [{ type: 'text', text: 'Done.' }] } })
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
  await page.getByText('Done.', { exact: true }).first().waitFor({ timeout: 40_000 })
  await page.waitForTimeout(1000)
  const input = page.getByRole('textbox', { name: 'Find in chat' })
  const find = async (word) => {
    await page.locator('.composer textarea').click()
    await page.keyboard.press(command('Control+f'))
    await input.fill(word)
    await page.waitForTimeout(1000)
  }
  // Where the match gone to is, from the top of the list.
  const at = () => list.evaluate((el) => {
    const range = [...(CSS.highlights.get('chat-find') ?? [])][0]
    if (!range) return null
    const box = range.getBoundingClientRect()
    const view = el.getBoundingClientRect()
    return { top: Math.round(box.top - view.top), view: Math.round(view.height) }
  })

  await find('pelican')
  const opened = await at()
  check('a long row find opens at the end keeps the match on the screen', !!opened && opened.top >= 0 && opened.top < opened.view, JSON.stringify(opened))
  await input.press('Escape')

  // A little above the end, which is still followed: a match that following keeps in view leaves it so.
  await list.evaluate((el) => { el.scrollTop = el.scrollHeight - el.clientHeight - 30 })
  await page.waitForTimeout(800)
  await find('Done.')
  check('a match that stays in view at the end leaves the end followed', !(await page.locator('.pane .chat-latest').isVisible()))
  await input.press('Escape')

  // A match only partly below the view, with another further down: it starts at the first.
  const walrus = () => list.evaluate((el) => [...el.querySelectorAll('p')].filter((p) => p.textContent === 'The walrus.').map((p) => Math.round(p.getBoundingClientRect().top - el.getBoundingClientRect().bottom)))
  await list.hover()
  for (let i = 0; i < 40 && (await walrus()).length < 2; i++) {
    await page.mouse.wheel(0, -300)
    await page.waitForTimeout(100)
  }
  // Until the first of the two stands across the bottom of the view.
  for (let i = 0; i < 20; i++) {
    const [first] = await walrus()
    if (first === undefined || Math.abs(first + 10) <= 3) break
    await list.evaluate((el, by) => { el.scrollTop += by }, first + 10)
    await page.waitForTimeout(200)
  }
  const placed = await walrus()
  await find('walrus')
  const count = await page.locator('.pane .chat .ts-count').textContent()
  check('a match partly below the view is where find starts', count === '1 / 2', JSON.stringify({ count, placed }))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
