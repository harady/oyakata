// End-to-end check of notes on a rendered document: left on its blocks (with the part selected),
// kept, following their blocks when the file is rewritten, never moving to another, and sent
// together to a session working in the folder.
//
//   pnpm build && pnpm e2e document-notes
//
// Runs hidden like layout.e2e.mjs. The agent is a stand-in that draws a prompt and writes down
// what is pasted into it.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const work = join(userData, 'app')
mkdirSync(join(work, 'docs'), { recursive: true })
const plan = join(work, 'docs', 'plan.md')
const PLAN = [
  '---', 'owner: docs', '---', '# Plan', '', 'We ship the loader first, then the cache.', '',
  '- Keep the old API', '- Drop the flags', '  - only after a warning', '', 'Yes.', '', '## Later', '', 'Yes.', '',
  '| Step | Days |', '| --- | --- |', '| Build | 3 |', '', '```js', 'load()', '```', '', '> [!NOTE]', '> Ask before deleting.', '',
]
writeFileSync(plan, PLAN.join('\n'))

// The stand-in: draws a prompt, then writes what is pasted into it (paste markers taken off) to a file.
const fake = join(userData, 'fake-agent.mjs')
writeFileSync(
  fake,
  `import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
const who = process.argv[2]
const out = join(process.env.OYAKATA_E2E_OUT, who + '.txt')
process.stdout.write('\\x1b[?2004h' + who + ' stand-in ready\\r\\n> ')
let buf = ''
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  const end = buf.indexOf('\\x1b[201~')
  if (end >= 0 && /\\r/.test(buf.slice(end))) {
    appendFileSync(out, buf.slice(0, end).replace('\\x1b[200~', ''))
    buf = ''
    process.stdout.write('\\r\\ngot it\\r\\n> ')
  }
})
`,
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_claude', vendor: 'claude', cwd: work, title: 'Write the plan', createdAt: 1, lastActiveAt: Date.now() - 3_600_000 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_claude' } }],
    activeWorkbenchId: 'wb',
    settings: { commands: { claude: `node '${fake}' claude` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const notes = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).diffNotes ?? []
let app
let page
const until = async (fn, timeout = 15000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(150)) if (await fn()) return true
  return false
}
const start = async () => {
  app = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), CODEX_HOME: join(userData, 'codex-home'), OYAKATA_E2E_OUT: userData },
  })
  page = await app.firstWindow()
}
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
const preview = () => page.getByRole('article', { name: 'Preview' })
/** The block a note is left on, told by its own words. */
const block = (selector, text) => preview().locator(`${selector}.note-block`, { hasText: text }).first()
const plus = (at) => at.locator('> .diff-note-add')
const leave = async (at, body) => {
  await at.hover()
  await plus(at).click()
  await preview().getByRole('textbox', { name: 'Note' }).fill(body)
  await preview().getByRole('button', { name: 'Add note' }).click()
}
/** What stands right before a note in the page: the words of its block. */
const above = (body) => preview().locator('.diff-note', { hasText: body }).evaluate((note) => {
  const under = note.closest('.diff-notes')
  const own = under.closest('li') ?? under.previousElementSibling
  return own?.firstChild?.nextSibling?.textContent?.trim() ?? ''
}).catch(() => null)

try {
  await start()
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('claude stand-in ready'), null, { timeout: 30_000 })
  await page.keyboard.press(command('Control+P'))
  const palette = page.locator('.palette')
  await palette.locator('input').fill('plan.md')
  await palette.getByRole('option').filter({ hasText: 'plan.md' }).waitFor({ timeout: 8_000 })
  await palette.locator('input').press('Enter')
  await page.getByRole('button', { name: 'Preview', exact: true }).click()
  await preview().getByText('We ship the loader').waitFor()
  check('no bar while there are no notes', (await page.locator('.file-editor .notes-bar').count()) === 0)
  const labels = await preview().locator('.diff-note-add').evaluateAll((all) => all.map((b) => Number(b.getAttribute('aria-label').match(/\d+/)[0])))
  check('each block takes a note, on its line of the file', labels.join(',') === '4,6,8,9,10,12,14,16,18,22,26', labels.join(','))
  check('the "+" shows only on the block pointed at', await (async () => {
    await block('li li', 'only after a warning').hover()
    return until(async () => (await preview().locator('.diff-note-add').evaluateAll((all) => all.filter((b) => getComputedStyle(b).opacity === '1').map((b) => b.getAttribute('aria-label')).join(','))) === 'Add a note on line 10')
  })())
  check('a callout is still drawn as one', (await preview().locator('.md-callout').count()) === 1)

  // Part of a paragraph selected: it is quoted.
  const first = block('p', 'We ship the loader')
  await first.evaluate((p) => {
    const text = [...p.childNodes].find((n) => n.nodeType === 3)
    getSelection().setBaseAndExtent(text, 8, text, 18)
  })
  await leave(first, 'Why first?')
  check('a note shows under its paragraph, with the part selected', (await above('Why first?')) === 'We ship the loader first, then the cache.' &&
    (await preview().locator('.diff-note', { hasText: 'Why first?' }).locator('.diff-note-quote').innerText()) === 'the loader', String(await above('Why first?')))
  await leave(preview().locator('p.note-block', { hasText: 'Yes.' }).nth(1), 'The second yes')
  await leave(block('li', 'Drop the flags'), 'Which flags?')
  check('a note on a list item comes before the list inside it', await preview().locator('.diff-note', { hasText: 'Which flags?' }).evaluate((n) => n.closest('.diff-notes').nextElementSibling?.localName === 'ul'))
  await leave(preview().locator('div.note-block').filter({ has: page.locator('table') }), 'Add a total')
  const bar = page.locator('.file-editor .notes-bar')
  check('the bar counts the notes', await until(async () => (await bar.locator('.notes-count').innerText()) === '4 notes to send'))
  check('they are kept with the state, with their lines', await until(() => notes().map((n) => n.line).join(',') === '6,16,9,18' && notes().every((n) => n.file === 'docs/plan.md')), JSON.stringify(notes().map((n) => [n.file, n.line])))
  await shot('document-notes-1-left.png')

  // Neither quoted nor found with the document.
  await page.getByRole('button', { name: 'File editor options' }).click()
  await page.getByText('Find in preview', { exact: true }).click()
  const find = page.getByRole('searchbox', { name: 'Find in preview' })
  await find.fill('Which flags?')
  check('looking for words in the document passes over the notes', await until(async () => (await page.locator('.document-find .ts-count').innerText()) === 'No results'))
  await find.press('Escape')

  // The file is rewritten while a note is being written: the notes follow, the box stays.
  const code = preview().locator('div.note-block').filter({ has: page.locator('pre') })
  await code.hover()
  await plus(code).click()
  const box = preview().getByRole('textbox', { name: 'Note' })
  await box.fill('Half a tho')
  const next = [...PLAN]
  next[5] = 'We ship the cache first.'
  next.splice(4, 0, '', 'A new opening paragraph.', '', 'Yes.')
  writeFileSync(plan, next.join('\n'))
  await preview().getByText('A new opening paragraph.').waitFor({ timeout: 15_000 })
  check('a note being written stays as the file changes', await until(async () => (await box.inputValue().catch(() => '')) === 'Half a tho'))
  await box.fill('Half a thought')
  await preview().getByRole('button', { name: 'Add note' }).click()
  check('and is left on its block, on the line it is on now', await until(() => notes().at(-1)?.body === 'Half a thought' && notes().at(-1).line === 22), JSON.stringify(notes().at(-1)))
  const gone = preview().getByRole('region', { name: 'Notes whose text was not found' })
  check('a note whose paragraph was rewritten goes to no other: it is listed at the top', (await gone.locator('.diff-note').count()) === 1 && (await gone.innerText()).includes('Why first?') && (await gone.innerText()).includes('Line 6 (when written)'), await gone.innerText().catch(() => 'none'))
  check('one of the paragraphs that say the same keeps its own note', await preview().locator('.diff-note', { hasText: 'The second yes' }).evaluate((n) => {
    const p = n.closest('.diff-notes').previousElementSibling
    return p.textContent === 'Yes.' && p.previousElementSibling?.textContent === 'Later'
  }).catch(() => false))
  await shot('document-notes-2-moved.png')

  // Sent together, with the lines as they are now.
  await bar.getByRole('button', { name: 'Send notes' }).click()
  const menu = page.getByRole('menu', { name: 'Send notes to' })
  await menu.locator('.menu-item', { hasText: 'Write the plan' }).click()
  const out = join(userData, 'claude.txt')
  const want = [
    'File: docs/plan.md\nLine: 6 when the comment was written; the text below is no longer in the file\nExcerpt: "the loader"\nUser comment: "Why first?"',
    'File: docs/plan.md\nLine: 13\nExcerpt: "Drop the flags"\nUser comment: "Which flags?"',
    'File: docs/plan.md\nLine: 20\nExcerpt: "Yes."\nUser comment: "The second yes"',
    'File: docs/plan.md\nLine: 22\nExcerpt: "Step Days Build 3"\nUser comment: "Add a total"',
    'File: docs/plan.md\nLine: 26\nExcerpt: "load()"\nUser comment: "Half a thought"',
  ].join('\n\n')
  await until(() => existsSync(out), 30_000)
  const got = existsSync(out) ? readFileSync(out, 'utf8').replace(/\r/g, '\n') : ''
  check('they go as one message, each with the line its text is on now', got === want, JSON.stringify(got))
  check('and are marked sent', await until(() => notes().length === 5 && notes().every((n) => typeof n.sentAt === 'number')))
  check('a sent note whose text is gone is folded away', await until(async () => (await gone.count()) === 0 && (await preview().locator('.document-notes-gone summary').innerText().catch(() => '')) === '1 earlier note (its text has changed)'))

  // Kept over a restart, and not among the notes on changes. One left unfinished too.
  const listed = block('li li', 'only after a warning')
  await listed.hover()
  await plus(listed).click()
  await preview().getByRole('textbox', { name: 'Note' }).fill('Not finished yet')
  await page.waitForTimeout(500)
  await app.close()
  await start()
  await page.locator('.pane .file-editor').waitFor({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Preview', exact: true }).click()
  check('the notes are there again after a restart', await until(async () => (await preview().locator('.diff-note', { hasText: 'Which flags?' }).count()) === 1))
  const unfinished = preview().getByRole('textbox', { name: 'Note' })
  check('and the one left unfinished', await until(async () => (await unfinished.inputValue()) === 'Not finished yet'))
  await unfinished.press('Escape')
  await page.locator('.file-editor .notes-bar').getByRole('button', { name: 'Send again' }).click()
  await page.getByRole('menu', { name: 'Send notes to' }).locator('.menu-item', { hasText: 'Delete all notes' }).click()
  check('Delete all notes takes them away', await until(async () => !notes().length && (await page.locator('.file-editor .notes-bar').count()) === 0))
} catch (error) {
  await shot('document-notes-error.png').catch(() => {})
  throw error
} finally {
  await app?.close().catch(() => {})
}
if (failed) {
  console.log(`${failed} failed`)
  process.exitCode = 1
} else console.log('all passed')
