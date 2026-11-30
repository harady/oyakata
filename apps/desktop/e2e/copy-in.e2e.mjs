// End-to-end check of copying files dropped from the file manager into a session's folder: a file
// whose name is taken gets a copy's name and writes over nothing; a folder is copied with what is
// in it, into the folder it was dropped on; a folder into itself, a link, or a folder that is not a
// session's are refused. A drag of files over a folder in the tree marks it. Drives a build of the
// app with Playwright; a real drag from the file manager cannot be made, so the copy is asked of
// the app as a drop asks it.
//
//   pnpm build && node e2e/copy-in.e2e.mjs
//
// Runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const work = join(userData, 'work')
const outside = join(userData, 'outside')
mkdirSync(join(work, 'docs'), { recursive: true })
mkdirSync(join(outside, 'pics'), { recursive: true })
writeFileSync(join(work, 'a.txt'), 'mine\n')
writeFileSync(join(outside, 'a.txt'), 'dropped\n')
writeFileSync(join(outside, 'pics', 'x.png'), 'png')
// A link to a folder (on Windows a junction, which needs no developer mode), and a folder with
// one in it.
const link = join(outside, 'link')
symlinkSync(join(outside, 'pics'), link, 'junction')
mkdirSync(join(outside, 'holds-link'))
symlinkSync(join(outside, 'pics'), join(outside, 'holds-link', 'inner'), 'junction')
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
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane').click({ position: { x: 40, y: 80 } })
  await page.keyboard.press('Control+Shift+L')
  const side = page.locator('.right-side')
  const row = (path) => side.locator(`.file-row[data-path="${path}"]`)
  await row('docs').waitFor()
  const copyIn = (sub, sources, folder = work) => page.evaluate(([f, s, p]) => window.oyakata.copyIntoFolder(f, s, p), [folder, sub, sources])

  // A drag of files over a folder marks it; leaving the tree clears it.
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.items.add(new File(['x'], 'x.txt'))
    window.__drag = dt
    document.querySelector('.file-row[data-path="docs"]').dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
  })
  check('a drag of files over a folder marks it', await until(async () => (await row('docs').getAttribute('class')).includes('drop-into')))
  await page.evaluate(() => document.querySelector('.file-tree').dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: document.body, dataTransfer: window.__drag })))
  check('and leaving the tree clears it', await until(async () => !(await row('docs').getAttribute('class')).includes('drop-into')))

  // A file whose name is taken: a copy's name, the file there as it was.
  let done = await copyIn('', [join(outside, 'a.txt')])
  check('a file whose name is taken is copied in as "a copy.txt"', JSON.stringify(done?.copied) === JSON.stringify([{ name: 'a copy.txt', renamed: true }]), JSON.stringify(done))
  check('the file there is not written over', readFileSync(join(work, 'a.txt'), 'utf8') === 'mine\n' && readFileSync(join(work, 'a copy.txt'), 'utf8') === 'dropped\n')
  done = await copyIn('', [join(outside, 'a.txt')])
  check('again: "a copy 2.txt"', done?.copied[0]?.name === 'a copy 2.txt', JSON.stringify(done))
  check('the tree shows what came', await until(async () => (await row('a copy.txt').count()) === 1 && (await row('a copy 2.txt').count()) === 1))

  // A folder, into the folder dropped on, with what is in it.
  done = await copyIn('docs', [join(outside, 'pics')])
  check('a folder is copied with what is in it', done?.copied[0]?.name === 'pics' && existsSync(join(work, 'docs', 'pics', 'x.png')), JSON.stringify(done))

  // Refused.
  done = await copyIn('docs', [join(work, 'docs')])
  check('a folder into itself is not copied', done?.skipped[0]?.why === 'inside' && done.copied.length === 0, JSON.stringify(done))
  check('nor into a folder outside the session’s', (await copyIn('..', [join(outside, 'a.txt')])) === null)
  check('nor into a folder that is not a session’s', (await copyIn('', [join(outside, 'a.txt')], outside)) === null)
  done = await copyIn('', [link, join(outside, 'holds-link')])
  check('a link is not copied, nor a folder with one in it', JSON.stringify(done?.skipped.map((s) => s.why)) === '["link","link"]' && !existsSync(join(work, 'link')) && !existsSync(join(work, 'holds-link')), JSON.stringify(done))
} finally {
  await app.close()
  await sleep(1000)
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
