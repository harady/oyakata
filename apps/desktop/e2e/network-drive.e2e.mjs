// A project on a network drive (Y:\app, really \\server\share\app) works as one on a local disk:
// its text is found, its files are listed, and its worktrees are made on the drive. One opened by
// the share's own path is not read, and says so instead of "No changes".
//
//   pnpm build && pnpm e2e network-drive
//
// It shares a folder of the computer with itself and connects a drive to it, which needs an
// administrator and changes the computer: it runs on GitHub's Windows machines only.
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

if (process.platform !== 'win32' || !process.env.GITHUB_ACTIONS) {
  console.log("skipped: it needs one of GitHub's Windows machines")
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const powershell = (command) => execFileSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8', timeout: 40_000, windowsHide: true })
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true })
const passed = (what) => console.log(`ok  ${what}`)

const disk = join(userData, 'disk')
for (const name of ['app', 'other']) {
  const folder = join(disk, name)
  mkdirSync(join(folder, 'src'), { recursive: true })
  git(folder, 'init', '-q', '-b', 'main')
  writeFileSync(join(folder, 'src', 'server.js'), 'listen(1)\n')
  git(folder, 'add', '.')
  git(folder, 'commit', '-qm', 'one')
  writeFileSync(join(folder, 'src', 'server.js'), 'listen(2)\n')
}
const SHARE = 'oyakata-check'
const DRIVE = 'Y:\\app'
const UNC = `\\\\localhost\\${SHARE}\\other`
powershell(`New-SmbShare -Name ${SHARE} -Path '${disk}' -FullAccess Everyone | Out-Null; net use Y: \\\\localhost\\${SHARE} /persistent:no`)

const session = (id, cwd) => ({ id, vendor: 'shell', cwd, title: id, createdAt: 1 })
const bench = (id) => ({ id: `wb_${id}`, name: `W ${id}`, layout: { kind: 'pane', id: `p_${id}`, sessionId: id } })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, sessions: [session('drive', DRIVE), session('share', UNC)], workbenches: [bench('drive'), bench('share')], activeWorkbenchId: 'wb_drive',
}))

let app
try {
  // What makes the drive different: Windows names what is on it by its share.
  assert.match(await realpath(DRIVE), /^\\\\/)
  app = await electron.launch({
    executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(15_000)
  await page.waitForSelector('.sidebar', { timeout: 40_000 })
  const ask = (name, ...args) => page.evaluate(([n, a]) => window.oyakata[n](...a), [name, args])

  const found = await ask('findFileContents', DRIVE, 'listen')
  assert.deepEqual(found.matches.map((match) => match.path), ['src/server.js'])
  passed('text in a project on a network drive is found')

  const files = await ask('instructionFiles', DRIVE)
  assert.equal(files?.find((file) => file.name === 'AGENTS.md' && file.scope === 'project')?.path, 'Y:\\app\\AGENTS.md')
  assert.ok(await ask('projectTools', DRIVE))
  passed('its instruction files and tools are listed, by the drive')

  assert.equal(await ask('repositoryRoot', DRIVE), DRIVE)
  const made = await ask('createWorktree', DRIVE, { name: 'try' })
  assert.equal(made.ok, true, JSON.stringify(made))
  assert.equal(made.path, 'Y:\\app\\.claude\\worktrees\\try')
  assert.deepEqual((await ask('listWorktrees', DRIVE)).worktrees.map((tree) => tree.path), [made.path])
  passed('a worktree of it is made and listed on the drive, where its changes can be read')

  assert.deepEqual(await ask('removeWorktree', made.root, made.path, made.branch, {}), { ok: true, branch: 'deleted' })
  assert.equal(existsSync(made.path), false)
  passed('and is taken away again')

  await page.locator('.sidebar').getByText('W share', { exact: true }).first().click()
  if (!(await page.locator('.right-side').count())) await page.locator('.side-toggle').click()
  const side = page.locator('.right-side')
  await side.getByRole('tab', { name: 'Changes' }).click()
  await side.getByText('The changes could not be read from the computer.').waitFor()
  assert.equal(await side.getByText('No changes', { exact: true }).count(), 0)
  passed('a folder opened by its share says its changes could not be read, not that there are none')
} finally {
  if (app) await closeApp(app)
  powershell(`net use Y: /delete /y; Remove-SmbShare -Name ${SHARE} -Force`)
}
console.log('all passed')
