// A real repository is not clean just because the app cannot run Git.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright-core'
import { spawnSyncHidden } from '../src/shared/hiddenChild.ts'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(import.meta.dirname, '..')
const data = tempFolder()
const repo = join(data, 'sample')
assert.equal(spawnSyncHidden('git', ['init', '-q', '-b', 'main', repo]).status, 0)
writeFileSync(join(repo, 'untracked.txt'), 'Example')
// A folder that is no repository itself, but holds some.
const several = join(data, 'several')
for (const name of ['first', 'second']) {
  mkdirSync(join(several, name), { recursive: true })
  assert.equal(spawnSyncHidden('git', ['init', '-q', '-b', 'main', join(several, name)]).status, 0)
}
const shell = join(data, 'shell.mjs')
writeFileSync(shell, "process.stdout.write('Ready\\r\\n'); process.stdin.resume()\n")
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [{ id: 's_sample', vendor: 'shell', cwd: repo, title: 'Sample', createdAt: 1 },
    { id: 's_several', vendor: 'shell', cwd: several, title: 'Several', createdAt: 2 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_sample' } }],
  activeWorkbenchId: 'wb_main',
  settings: { defaultVendor: 'shell', shell: '"' + process.execPath + '" "' + shell + '"' },
}))

const env = { ...process.env }
for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key]
if (process.platform !== 'win32') {
  // Keep login profiles from restoring Git when the app reads the shell's PATH.
  env.SHELL = join(data, 'login-shell')
  writeFileSync(env.SHELL, '#!/bin/sh\nexec /bin/sh -c "$4"\n', { mode: 0o755 })
  env.OYAKATA_SHELL_ENV = '1'
}
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'), args: [appDir],
  env: { ...env, PATH: process.platform === 'win32' ? join(process.env.SystemRoot, 'System32') : data,
    OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
try {
  const page = await app.firstWindow()
  await page.locator('.pane-head').first().click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+D' : 'Control+Shift+D')
  const panel = page.locator('.right-side')
  await panel.getByText(/Git was not found.*quit Oyakata completely/).waitFor()
  assert.doesNotMatch(await panel.innerText(), /No changes|no base branch|ENOENT/i)
  console.log('PASS Changes explains why it cannot read the repository')
  await page.locator('.sidebar').getByText('Several', { exact: true }).click()
  await panel.getByText(/Git was not found/).nth(1).waitFor()
  assert.doesNotMatch(await panel.innerText(), /could not be read|No changes/)
  console.log('PASS Changes of a folder that holds repositories says it for each')
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.locator('.pick-item[title]', { hasText: 'sample' }).click()
  const chip = draft.locator('.worktree-chip[title*="quit Oyakata completely"]')
  await chip.waitFor()
  assert(await chip.isDisabled())
  assert(await draft.locator('.start').isEnabled())
  console.log('PASS Worktree explains why it is unavailable and the session can still start')
} finally {
  await closeApp(app)
}
