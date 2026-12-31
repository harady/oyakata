// A measuring script, not a check. How long an edit takes to show in an open diff, and what the
// computer worked in processor seconds while nothing and while much is written.
//
//   node e2e/perf-changes-pace.mjs <build's apps/desktop> <small|folder of a clone> <label>
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const [appDir, what, label] = [resolve(process.argv[2]), process.argv[3], process.argv[4]]
const userData = mkdtempSync(join(tmpdir(), 'pace-'))
const repo = what === 'small' ? join(userData, 'app') : resolve(what)
const git = (...a) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...a], { cwd: repo, windowsHide: true, maxBuffer: 1 << 29 })
if (what === 'small') {
  mkdirSync(repo)
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'pace-one.txt'), 'one\n')
  writeFileSync(join(repo, 'pace-two.txt'), 'one\n')
  git('add', '.')
  git('commit', '-q', '-m', 'first')
} else {
  git('checkout', '-q', '--', '.')
  git('clean', '-qfd')
  writeFileSync(join(repo, 'pace-one.txt'), 'one\n')
  writeFileSync(join(repo, 'pace-two.txt'), 'one\n')
  git('add', 'pace-one.txt', 'pace-two.txt')
  git('commit', '-q', '--allow-empty', '-m', 'two files to write')
  // Or they are listed as committed on this branch too.
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
}
writeFileSync(join(repo, 'pace-one.txt'), 'start\n')
writeFileSync(join(repo, 'pace-two.txt'), 'start\n')
writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2,
  sessions: [{ id: 's', vendor: 'shell', cwd: repo, title: 'S', createdAt: 1, lastActiveAt: Date.now() - 3600000 }],
  workbenches: [{ id: 'w', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's', tabs: ['s'] } }], activeWorkbenchId: 'w' }))
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const page = await app.firstWindow()
await page.waitForSelector('.pane .xterm')
const side = page.locator('.right-side')
if (!await side.count()) await page.locator('.topbar .side-toggle').click()
await side.getByRole('tab', { name: 'Changes' }).click()
await side.locator('.changes-file-row', { hasText: 'pace-one.txt' }).click({ timeout: 60000 })
await side.locator('.changes-file.open .diff-box').waitFor({ timeout: 60000 })

const say = (line) => {
  console.log(`${label} ${line}`)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${label} ${line}\n\n`)
}
const wait = (ms) => page.waitForTimeout(ms)
let n = 0
const edit = async () => {
  const word = `w${n++}x`
  const at = Date.now()
  writeFileSync(join(repo, 'pace-one.txt'), `${word}\n`)
  await page.waitForFunction((w) => document.querySelector('.right-side .changes-file.open .diff-box')?.textContent.includes(w), word, { timeout: 60000, polling: 100 }).catch(async (error) => {
    console.log(await side.innerText().then((t) => t.slice(0, 1500), String))
    throw error
  })
  console.log(`${label} edit ${n}: ${Date.now() - at} ms`)
  return Date.now() - at
}
const writeEvery = async (ms, forMs) => {
  const end = Date.now() + forMs
  for (let k = 0; Date.now() < end; k++) {
    writeFileSync(join(repo, 'pace-two.txt'), `busy ${k}\n`)
    await wait(ms)
  }
}
/** Seconds the processors of the whole computer were at work: git's runs are over before they could be asked. */
const busy = () => cpus().reduce((sum, { times }) => sum + times.user + times.sys + times.irq, 0) / 1000
const cpuOf = async (name, run) => {
  await wait(15000)
  const [from, at] = [busy(), Date.now()]
  await run()
  say(`cpu ${name}: ${(busy() - from).toFixed(1)} processor s in ${((Date.now() - at) / 1000).toFixed(0)} s`)
}
const times = async (name, before) => {
  const list = []
  for (let i = 0; i < 5; i++) {
    await before()
    list.push(await edit())
  }
  say(`latency ${name}: ${list.join(' ')} ms`)
}
await times('after 20 s quiet', () => wait(20000))
await times('5 s after the last', () => wait(5000))
await times('after writing for 8 s', async () => {
  await wait(15000)
  await writeEvery(500, 8000)
})
await cpuOf('idle', () => wait(60000))
await cpuOf('writing every 0.5 s', () => writeEvery(500, 60000))
await cpuOf('writing every 3 s', () => writeEvery(3000, 60000))
await app.close()
