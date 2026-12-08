// End-to-end check of the Markdown preview of a file opened in a pane: the front matter at the top
// of a file is shown apart from the text, and folds away at a click.
//
//   pnpm build && node e2e/markdown-preview.e2e.mjs
//
// Runs hidden like the other checks. The session is a plain shell, so no agent is started.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
writeFileSync(join(work, 'with-front.md'), '---\ntitle: Release notes\ntags: [a, b]\n---\n# Heading\n\nBody text.\n')
const filler = Array.from({ length: 60 }, (_, i) => `Line ${i} of the text.\n`).join('\n')
writeFileSync(join(work, 'long.md'), `# Guide\n\n**First** needle.\n\n${filler}\n## Second part\n\n${filler}\n### Detail\n\n${filler}\n## Last part\n\nFIRST needle.\n\nSoft wrapped\nphrase.\n\nSpace **around**  formatting.\n\nAcross a separate\n\nparagraph.\n\nHard wrapped  \nline.\n`)
writeFileSync(join(work, 'flow.md'), '# Flow\n\n```mermaid\ngraph TD\n  A[Start] --> B[Done]\n```\n\nNot finished:\n\n```mermaid\ngraph TD\n  A -->\n```\n')
writeFileSync(join(work, 'chart.mmd'), 'graph TD\n  X[Begin] --> Y[End]\n')
// An image in a diagram on another computer: 192.0.2.1 is an address kept for examples, which nothing answers.
writeFileSync(join(work, 'share-image.md'), '# Picture\n\n```mermaid\ngraph TD\n  A["<img src=\'//192.0.2.1/share/a.png\'> Picture"] --> B[Done]\n```\n')
writeFileSync(join(work, 'plain.md'), '# Only a heading\n\n---\n\nA rule above, not front matter.\n\n> [!WARNING]\n> Read **before** proceeding.\n\n> Ordinary quote.\n')

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_work', vendor: 'shell', cwd: work, title: 'Work', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_work' } }],
    activeWorkbenchId: 'wb',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 10000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(150)) if (await fn().catch(() => false)) return true
  return false
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_FOLD_AFTER_MS: '250' } })
const page = await app.firstWindow()
try {
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane').click({ position: { x: 40, y: 80 } })
  await page.keyboard.press(command('Control+Shift+L'))
  const side = page.locator('.right-side')
  await side.waitFor()
  const row = (path) => side.locator(`.file-row[data-path="${path}"]`)
  const preview = page.locator('.pane .file-preview')

  await row('with-front.md').click()
  await page.getByRole('button', { name: 'Preview', exact: true }).click()
  check('a file with front matter shows it apart, open', await until(page, async () => (await preview.locator('details.front-matter[open]').count()) === 1 && (await preview.locator('details.front-matter pre').innerText()).includes('title: Release notes')))
  check('the text after it is the page', await until(page, async () => (await preview.locator('h1').innerText()) === 'Heading' && !(await preview.innerText()).includes('---')))
  await preview.locator('details.front-matter summary').click()
  check('pressed, it folds away', await until(page, async () => (await preview.locator('details.front-matter[open]').count()) === 0))

  // The headings, listed down the left; pressing one goes to it.
  await row('long.md').click()
  await page.getByRole('button', { name: 'Preview', exact: true }).click({ timeout: 3000 }).catch(() => {})
  const outline = preview.locator('nav.md-outline')
  check('a page with several headings lists them down the left', await until(page, async () => (await outline.locator('button').count()) === 4 && (await outline.locator('button').nth(1).innerText()) === 'Second part'))
  check('a lower heading is indented under the higher one', await until(page, async () => {
    const pad = (i) => outline.locator('button').nth(i).evaluate((b) => parseInt(getComputedStyle(b).paddingLeft, 10))
    return (await pad(2)) > (await pad(1))
  }))
  await outline.locator('button', { hasText: 'Second part' }).click()
  check('pressing one goes to that heading', await until(page, async () => preview.evaluate((p) => p.scrollTop > 200)))
  // In a pane too narrow for both, the contents go above the text and the text keeps its width.
  await preview.evaluate((p) => { p.style.width = '420px' })
  check('in a narrow pane the text keeps its width', await until(page, async () => (await preview.locator('.md-body').evaluate((b) => b.getBoundingClientRect().width)) > 300))
  check('and the contents are above it', await until(page, async () => (await outline.evaluate((n) => n.offsetTop + n.offsetHeight)) <= (await preview.locator('.md-body').evaluate((b) => b.offsetTop))))
  await preview.evaluate((p) => { p.style.width = '' })
  const options = page.getByRole('button', { name: 'File editor options', exact: true })
  await options.click()
  await page.getByRole('menuitemcheckbox', { name: 'Show contents', exact: true }).click()
  check('the editor menu can hide the outline', await until(page, async () => !(await outline.isVisible())))
  await options.click()
  await page.getByRole('menuitemcheckbox', { name: 'Show contents', exact: true }).click()
  check('the outline can be opened again', await until(page, () => outline.isVisible()))
  await options.click()
  await page.getByText('Find in preview', { exact: true }).click()
  const find = page.getByRole('searchbox', { name: 'Find in preview', exact: true })
  await find.fill('first needle')
  const picked = () => page.evaluate(() => [...(CSS.highlights.get('document-find') ?? [])][0]?.toString())
  check('preview search finds the displayed words across inline formatting', await until(page, async () => await picked() === 'First needle'))
  await find.press('Enter')
  check('the next rendered occurrence is selected', await until(page, async () => await picked() === 'FIRST needle' && await preview.evaluate((p) => p.scrollTop > 500)))
  await find.fill('Soft wrapped phrase.')
  check('search follows the collapsed soft line break and highlights the original text',
    await until(page, async () => await picked() === 'Soft wrapped\nphrase.'))
  await find.fill('Space around formatting.')
  check('the highlight maps a visible space back to a run of spaces across formatted text',
    await until(page, async () => await picked() === 'Space around  formatting.'))
  await find.fill('a separate paragraph.')
  check('the search keeps two paragraphs separate',
    await until(page, async () => await page.locator('.document-find .ts-count').innerText() === 'No results' && !(await picked())))
  await find.fill('Hard wrapped line.')
  check('a Markdown hard break still separates the two lines',
    await until(page, async () => await page.locator('.document-find .ts-count').innerText() === 'No results' && !(await picked())))
  await find.press('Escape')
  check('closing preview search clears its highlight', await until(page, async () => !(await find.isVisible()) && !(await picked())))
  // With OYAKATA_SHOT set, a picture of the page is saved there (for a pull request).
  if (process.env.OYAKATA_SHOT) {
    const b64 = await app.evaluate(async ({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents
      wc.invalidate()
      await new Promise((r) => setTimeout(r, 400))
      return (await wc.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(process.env.OYAKATA_SHOT, Buffer.from(b64, 'base64'))
  }

  await row('plain.md').click()
  await page.getByRole('button', { name: 'Preview', exact: true }).click({ timeout: 3000 }).catch(() => {})
  check('a rule that does not begin the file is left in the text', await until(page, async () => (await preview.locator('h1').innerText()) === 'Only a heading' && (await preview.locator('details.front-matter').count()) === 0 && (await preview.locator('hr').count()) === 1))
  check('a Markdown alert has a title and retains its formatting', await until(page, async () =>
    (await preview.getByRole('complementary', { name: 'Warning' }).locator('strong').allTextContents()).join('|') === 'Warning|before'))
  check('ordinary quotes remain quotes', (await preview.locator('blockquote').innerText()).trim() === 'Ordinary quote.')

  // A mermaid block in a page, and a .mmd file, are drawn as diagrams; one that cannot be drawn stays as its text.
  await row('flow.md').click()
  await page.getByRole('button', { name: 'Preview', exact: true }).click({ timeout: 3000 }).catch(() => {})
  check('a mermaid block in a page is drawn as a diagram', await until(page, async () => (await preview.locator('.diagram svg').count()) === 1 && (await preview.locator('.diagram').first().innerText()).includes('Start'), 20000))
  check('one that cannot be drawn shows as its text', await until(page, async () => (await preview.locator('pre', { hasText: 'A -->' }).count()) === 1))
  // The page is a file, so `//host/…` in it is a file on that computer. It is never fetched: it
  // fails at once. A diagram waits for its images before it is drawn, so one fetched would hold it
  // up for some 20 seconds while Windows tried to connect to that computer.
  await row('share-image.md').click()
  await page.getByRole('button', { name: 'Preview', exact: true }).click({ timeout: 3000 }).catch(() => {})
  const shareImage = preview.locator('.diagram img')
  const withImage = await until(page, async () => (await shareImage.count()) === 1, 10000)
  const notFetched = withImage && await until(page, () => shareImage.evaluate((img) => img.complete && img.naturalWidth === 0), 3000)
  check('an image in a diagram from another computer is not fetched', notFetched,
    withImage ? '' : 'no diagram with its image within 10 s: the drawing waited for the image, or drew none')
  await row('chart.mmd').click()
  check('a .mmd file opens as its diagram', await until(page, async () => (await preview.locator('.diagram svg').count()) === 1 && (await preview.locator('.diagram').first().innerText()).includes('Begin'), 20000))
  const viewport = preview.locator('.diagram-viewport')
  await preview.getByRole('button', { name: 'Zoom in' }).click()
  check('a standalone diagram can be enlarged', await until(page, () => viewport.evaluate((p) => p.scrollWidth > p.clientWidth)))
  const box = await viewport.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + Math.min(30, box.height / 2)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 75, y, { steps: 5 })
  await page.mouse.up()
  check('dragging the diagram pans the enlarged view', await until(page, () => viewport.evaluate((p) => p.scrollLeft > 0)))
  await preview.getByRole('button', { name: 'Fit diagram' }).click()
  check('fit restores the diagram width and position', await until(page, () => viewport.evaluate((p) => p.scrollWidth === p.clientWidth && p.scrollLeft === 0)))
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
