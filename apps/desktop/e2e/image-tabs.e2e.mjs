// An image opened as a tab shows its picture: a GIF plays, a large one too, an SVG runs none of its
// scripts and can be read as text. One outside the session's folder says so, with another way to open it.
//
//   pnpm build && node e2e/image-tabs.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = resolve(appDir, '../../.scratch/e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const repo = join(userData, 'app')
const outside = join(userData, 'Pictures')
for (const folder of [repo, outside]) mkdirSync(folder)

/** A GIF of whole frames, each of one colour, every 0.2 s for ever; `padding` bytes of comment make it large. */
function gif(size, colors, padding = 0) {
  const blocks = (data) => [...Array(Math.ceil(data.length / 255)).keys()].map((i) => data.subarray(i * 255, i * 255 + 255)).flatMap((part) => [Buffer.from([part.length]), part])
  // Each pixel after a clear code, so every code is three bits long.
  const frame = (color) => {
    const bits = [...Array(size * size)].map(() => [4, color]).flat().concat(5)
    const bytes = Buffer.alloc(Math.ceil((bits.length * 3) / 8))
    bits.forEach((code, i) => { for (let b = 0; b < 3; b++) if (code & (1 << b)) bytes[(i * 3 + b) >> 3] |= 1 << ((i * 3 + b) & 7) })
    return Buffer.concat([Buffer.from([0x21, 0xf9, 4, 4, 20, 0, 0, 0, 0x2c, 0, 0, 0, 0, size, 0, size, 0, 0, 2]), ...blocks(bytes), Buffer.from([0])])
  }
  return Buffer.concat([
    Buffer.from('GIF89a'), Buffer.from([size, 0, size, 0, 0x80, 0, 0]), Buffer.from(colors.flat()),
    Buffer.from([0x21, 0xff, 11]), Buffer.from('NETSCAPE2.0'), Buffer.from([3, 1, 0, 0, 0]),
    ...(padding ? [Buffer.from([0x21, 0xfe]), ...blocks(Buffer.alloc(padding, 97)), Buffer.from([0])] : []),
    frame(0), frame(1), Buffer.from([0x3b]),
  ])
}
const TEAL = [0, 128, 128]
const RED = [220, 40, 40]
writeFileSync(join(repo, 'moving.gif'), gif(60, [TEAL, RED], 4_300_000))
writeFileSync(join(repo, 'huge.gif'), gif(60, [TEAL, RED], 8_500_000))
writeFileSync(join(repo, 'broken.png'), 'not a picture')
writeFileSync(join(repo, 'drawn.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="70" height="50" onload="window.top.svgRan = 1"><script>window.top.svgRan = 1</script><rect width="70" height="50" fill="teal"/></svg>\n')
writeFileSync(join(outside, 'notes.txt'), 'words\n')
writeFileSync(join(outside, '.env'), 'KEY=1\n')
writeFileSync(join(outside, 'cat.gif'), gif(60, [TEAL, RED]))

const tab = (name) => `file:${join(repo, name)}`
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's', vendor: 'shell', cwd: repo, title: 'Shell', createdAt: 1 }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's', tabs: ['s', tab('drawn.svg'), tab('broken.png'), tab('huge.gif')] } }],
  activeWorkbenchId: 'wb',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ` (${detail})` : ''}`)
}
// As started from the desktop, where cmd.exe looks in a command's own folder first.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath'))
const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
const page = await app.firstWindow()
const until = async (fn, timeout = 15_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(100)) if (await fn()) return true
  return false
}
const picture = async () => Buffer.from(await app.evaluate(async ({ BrowserWindow }) => {
  const contents = BrowserWindow.getAllWindows()[0].webContents
  contents.invalidate()
  await new Promise((done) => setTimeout(done, 100))
  return (await contents.capturePage()).toPNG().toString('base64')
}), 'base64')
const shot = async (name) => writeFileSync(join(shotsDir, `image-tabs-${name}.png`), await picture())
const pane = page.locator('.pane')
const show = (name) => pane.locator('.tab', { hasText: name }).first().click()
const img = pane.locator('.image-file img')
const width = () => img.evaluate((el) => (el.complete ? el.naturalWidth : 0), null, { timeout: 500 }).catch(() => 0)
const said = () => pane.locator('.file-editor').innerText({ timeout: 500 }).catch(() => '')
/** The colour at the middle of the picture as it is on screen. */
const colour = async () => {
  const box = await img.boundingBox()
  return app.evaluate(async ({ BrowserWindow }, { x, y }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.invalidate()
    const image = await contents.capturePage({ x, y, width: 1, height: 1 })
    return [...image.toBitmap().subarray(0, 3)].reverse().join()
  }, { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) })
}
const run = async (line) => {
  await show('Shell')
  await pane.locator('.xterm').click()
  await page.keyboard.insertText(line)
  await page.keyboard.press('Enter')
}

try {
  await page.waitForSelector('.pane .xterm-rows')
  await until(() => page.evaluate(() => /[>$]\s*$/.test(document.querySelector('.pane .xterm-rows')?.textContent?.trimEnd() ?? '')))

  await run('oyakata open moving.gif')
  check('an agent’s "oyakata open" adds a tab for the image', await until(async () => (await pane.locator('.tab', { hasText: 'moving.gif' }).count()) === 1))
  await show('moving.gif')
  check('the tab shows the picture, of a file of 4.3 MB too', await until(async () => (await width()) === 60), await said())
  const seen = new Set()
  check('and a GIF plays', await until(async () => seen.add(await colour()).size > 1), [...seen].join(' '))
  check('its size is told', await until(async () => (await pane.locator('.image-file-size').innerText({ timeout: 500 }).catch(() => '')) === '60 × 60'))
  await shot('gif')
  await img.click()
  const viewer = page.locator('.image-viewer')
  check('a press opens it over the app, to zoom', await until(() => viewer.isVisible()))
  await page.keyboard.press('Escape')
  await until(async () => (await viewer.count()) === 0)
  writeFileSync(join(repo, 'moving.gif'), gif(90, [RED, TEAL]))
  check('one made again shows as it is now', await until(async () => (await width()) === 90))

  await show('drawn.svg')
  check('an SVG shows its picture', await until(async () => (await width()) === 70), await said())
  check('and none of its scripts run', (await page.evaluate(() => window.svgRan)) === undefined)
  await shot('svg')
  await pane.getByRole('button', { name: 'Show source' }).click()
  check('its text is still there to edit', await until(() => pane.locator('.monaco-editor .view-lines').innerText({ timeout: 500 }).then((text) => text.includes('svg'), () => false)))

  await show('broken.png')
  check('a file that is no picture says so', await until(async () => (await said()).includes('This image cannot be shown.')), await said())
  await show('huge.gif')
  check('one too large says so, with another way to open it', await until(async () => /too large to open here[^]*Open in another app/.test(await said())), await said())

  await run(`oyakata open "${join(outside, 'cat.gif')}"`)
  await until(async () => (await pane.locator('.tab', { hasText: 'cat.gif' }).count()) === 1)
  await show('cat.gif')
  check('one outside the session’s folder says so, with another way to open it', await until(async () => /outside the session’s folder[^]*Open in another app/.test(await said())), await said())
  check('and is not shown', (await img.count()) === 0)
  await shot('outside')
  const showHere = pane.getByRole('button', { name: 'Show here' })
  await showHere.click()
  check('until the person asks for it', await until(async () => (await width()) === 60), await said())
  await show('Shell')
  await show('cat.gif')
  check('it is still shown when the tab is come back to', await until(async () => (await width()) === 60), await said())
  await pane.getByRole('button', { name: 'Close tab cat.gif' }).click()
  await until(async () => (await pane.locator('.tab', { hasText: 'cat.gif' }).count()) === 0)
  await run(`oyakata open "${join(outside, 'cat.gif')}"`)
  await until(async () => (await pane.locator('.tab', { hasText: 'cat.gif' }).count()) === 1)
  await show('cat.gif')
  check('and asks again once it was closed', await until(() => showHere.isVisible()) && (await img.count()) === 0, await said())
  await run(`oyakata open "${join(outside, 'notes.txt')}"`)
  await until(async () => (await pane.locator('.tab', { hasText: 'notes.txt' }).count()) === 1)
  await show('notes.txt')
  const text = () => pane.locator('.monaco-editor .view-lines').innerText({ timeout: 500 }).catch(() => '')
  check('a text file outside is not shown by itself either', await until(() => showHere.isVisible()) && (await pane.locator('.monaco-editor').count()) === 0, await said())
  await showHere.click()
  check('it is shown once the person asks', await until(async () => (await text()).includes('words')), await said())
  check('and says it is read-only', await pane.getByText('Read-only', { exact: true }).isVisible())
  await pane.locator('.monaco-editor .view-lines').click()
  await page.keyboard.type('typed')
  await page.keyboard.press('ControlOrMeta+s')
  await shot('outside-text')
  check('typing in it changes nothing', !(await text()).includes('typed') && readFileSync(join(outside, 'notes.txt'), 'utf8') === 'words\n')
  await pane.getByRole('button', { name: 'Open in another app' }).click()
  const opened = () => app.evaluate(() => globalThis.oyakataTestOpened)
  check('it can still be opened in another app', await until(async () => /notes\.txt$/.test((await opened())?.path ?? '')), JSON.stringify(await opened()))
  await show('Shell')
  await show('notes.txt')
  check('it is still shown when its tab is come back to', await until(async () => (await text()).includes('words')), await said())
  await run(`oyakata open "${join(outside, '.env')}"`)
  await until(async () => (await pane.locator('.tab', { hasText: '.env' }).count()) === 1)
  await show('.env')
  check('one that may hold passwords is never offered', await until(async () => /may hold passwords or keys/.test(await said())) && (await showHere.count()) === 0, await said())
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'All passed')
process.exit(failed ? 1 : 0)
