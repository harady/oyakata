// End-to-end check that the file editor keeps a file's line ends: a file with CRLF ends, edited and
// saved, still has CRLF ends only (and one with LF ends, LF only), with no line end added or taken
// at its end. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/editor-eol.e2e.mjs
//
// Runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)
const crlf = join(work, 'crlf.txt')
const lf = join(work, 'lf.txt')
writeFileSync(crlf, 'one\r\ntwo\r\nthree')
writeFileSync(lf, 'one\ntwo\nthree\n')
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_work', vendor: 'shell', cwd: work, title: 'Work', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_work' } }],
    activeWorkbenchId: 'wb',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 10_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test().catch(() => false)) return true
    await sleep(150)
  }
  return false
}
const disk = (path) => readFileSync(path, 'utf8')
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane').click({ position: { x: 40, y: 80 } })
  await page.keyboard.press('Control+Shift+L')
  const side = page.locator('.right-side')
  const lines = page.locator('.pane .file-editor .view-lines')
  /** Opens a file, adds a line after its second, and saves. */
  const editAndSave = async (name) => {
    await side.locator(`.file-row[data-path="${name}"]`).dblclick()
    await until(async () => (await lines.innerText()).includes('two'))
    await lines.click()
    await page.keyboard.press('Control+Home')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('added')
    await page.keyboard.press('Control+S')
  }
  await editAndSave('crlf.txt')
  check('a file with CRLF ends, edited and saved, keeps CRLF ends only', await until(async () => disk(crlf) === 'one\r\ntwo\r\nadded\r\nthree'), JSON.stringify(disk(crlf)))
  await editAndSave('lf.txt')
  check('and one with LF ends, LF only, its last line end kept', await until(async () => disk(lf) === 'one\ntwo\nadded\nthree\n'), JSON.stringify(disk(lf)))
} finally {
  await app.close()
  await sleep(1000)
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
