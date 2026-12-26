// Changing the title and description, with GitHub stood in for by a file.
// Run with pnpm e2e pr-edit. Use the translated field labels from the create form.
import assert from 'node:assert/strict'
import { app as menu } from '../src/renderer/src/ja/app.ts'
import { common } from '../src/renderer/src/ja/common.ts'
import { ja as words } from '../src/renderer/src/i18n.ja.ts'
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const repo = join(userData, 'app')
mkdirSync(repo)
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' })
git(repo, 'init', '-q', '-b', 'main')
git(repo, 'commit', '-q', '--allow-empty', '-m', 'first')
const loader = join(userData, 'loader')
git(repo, 'worktree', 'add', '-q', '-b', 'feature/loader', loader)

const url = 'https://github.com/example/app/pull/7'
const pulls = join(userData, 'prs.json')
writeFileSync(pulls, JSON.stringify([{ number: 7, title: 'Fix the loader', url, state: 'OPEN', isDraft: false, headRefName: 'feature/loader', updatedAt: '2026-12-01T00:00:00Z' }]))
const view = join(userData, 'view.json')
const stand = (fields = {}) => writeFileSync(view, JSON.stringify({ 7: {
  url, login: 'maple', id: 'pr7', title: 'Fix the loader', description: 'Read **50** rows.\n', viewerCanUpdate: true,
  comments: [], reviews: [], ...fields,
} }))
const comments = join(userData, 'comments.json')
writeFileSync(comments, JSON.stringify({ login: 'maple', comments: [] }))
const checks = join(userData, 'checks.json')
writeFileSync(checks, '{"7":[]}')
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, settings: { language: 'ja' },
  sessions: [{ id: 's_loader', vendor: 'shell', cwd: loader, title: 'Loader work', createdAt: 1, existingWorktree: { root: repo, path: loader, branch: 'feature/loader' } },
    { id: 's_notes', vendor: 'shell', cwd: userData, title: 'Notes', createdAt: 2 }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_loader', tabs: ['s_loader', 's_notes'] } }],
  activeWorkbenchId: 'wb',
}))
stand({ viewerCanUpdate: false })
const app = await electron.launch({ executablePath: electronPath, args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'ja',
    OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_PULL_REQUEST_VIEW: view,
    OYAKATA_E2E_REVIEW_COMMENTS: comments, OYAKATA_E2E_PULL_REQUEST_CHECKS: checks } })
try {
  const page = await app.firstWindow()
  const row = page.locator('.sidebar .session', { hasText: 'Loader work' })
  await row.locator('.s-pr').waitFor({ timeout: 30_000 })
  const dialog = page.locator('dialog.pr-activity')
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  const open = async () => {
    await row.click({ button: 'right' })
    await page.getByText(menu['Open pull request #{number}'].replace('{number}', '7'), { exact: true }).click()
    await dialog.locator('.pr-description strong').waitFor()
  }
  const shot = async (name) => {
    const rect = await dialog.boundingBox()
    await captureWindow(app, join(shotsDir, name + '.png'), Object.fromEntries(Object.entries(rect).map(([k, n]) => [k, Math.round(n)])))
  }
  await open()
  assert.equal(await button(common.Edit).count(), 0)
  await page.keyboard.press('Escape')
  stand()
  await open()
  await button(common.Edit).click()
  const title = dialog.getByLabel(words['Pull request title'])
  const body = dialog.getByLabel(words['Pull request description'])
  assert.equal(await body.inputValue(), 'Read **50** rows.\n')
  for (const field of [title, body]) {
    assert.ok(await field.evaluate((node) => {
      const style = getComputedStyle(node)
      return style.fontFamily === getComputedStyle(node.parentElement).fontFamily &&
        parseFloat(style.paddingLeft) > 0 && parseFloat(style.borderRadius) > 0
    }))
  }
  await title.fill('Show the first 50 results sooner')
  await body.fill('Read **50** rows first.\n\nFetch more as the list scrolls.')
  await shot('pr-edit')
  await page.evaluate(() => {
    window.confirmed = 0
    window.confirm = () => { window.confirmed++; return false }
  })
  await button(common.Cancel).click()
  await button(common.Close).click()
  await page.keyboard.press('Escape')
  stand({ description: 'Someone else changed this.' })
  await button(common.Save).click()
  const alert = dialog.getByRole('alert')
  await alert.getByText(words['Copy your draft before loading the latest version.']).waitFor()
  await shot('pr-edit-changed')
  await button(words['Load latest version']).click()
  assert.equal(await page.evaluate(() => window.confirmed), 4)
  assert.equal(await title.inputValue(), 'Show the first 50 results sooner')
  assert.equal(existsSync(view + '.writes'), false)
  await button(words['Copy draft']).click()
  assert.match(await app.evaluate(() => globalThis.oyakataTestClipboard), /^Show the first 50 results sooner\n\nRead/)
  await page.evaluate(() => { window.confirm = () => true })
  await button(words['Load latest version']).click()
  await dialog.getByText('Someone else changed this.').waitFor()
  await button(common.Edit).click()
  await title.fill('New title')
  stand({ login: 'river', description: 'Someone else changed this.' })
  await button(common.Save).click()
  await alert.getByText(words['You can no longer edit this pull request with this account.']).waitFor()
  assert.equal(existsSync(view + '.writes'), false)
  stand({ lose: true, description: 'Someone else changed this.' })
  await button(common.Save).click()
  await alert.getByText(words['Could not confirm the save. Check the pull request before trying again.']).waitFor()
  assert.equal(await title.inputValue(), 'New title')
  // A retry recognizes the saved text and does not post another update.
  await button(common.Save).click()
  await dialog.getByText(words['Saved to GitHub.']).waitFor()
  await dialog.locator('.pr-view-title', { hasText: 'New title' }).waitFor()
  await button(common.Edit).click()
  await body.fill('')
  await button(common.Save).click()
  await dialog.getByText(words['Saved to GitHub.']).waitFor()
  assert.deepEqual(readFileSync(view + '.writes', 'utf8').trim().split('\n').map(JSON.parse), [
    { pullRequestId: 'pr7', title: 'New title' }, { pullRequestId: 'pr7', body: '' },
  ])
  // Hold the review reply until after the person tries to edit the description.
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  stand()
  const thread = (body) => writeFileSync(comments, JSON.stringify({ login: 'maple', comments: [{
    id: 81, path: 'src/loader.ts', line: 3, body, user: { login: 'reviewer' },
    pull_request_url: 'https://api.github.com/repos/example/app/pulls/7',
  }] }))
  thread('How many rows?')
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('pr:review-view')
    ipcMain.handle('pr:review-view', () => ({ ok: true, head: 'a'.repeat(40), login: 'maple', own: true }))
    ipcMain.removeHandler('pr:review-submit')
    const reply = new Promise((resolve) => {
      globalThis.finishReview = () => resolve({ ok: true })
    })
    ipcMain.handle('pr:review-submit', () => reply)
  })
  await open()
  await button(words['Reply…']).click()
  const reply = dialog.locator('.review-comment-form textarea')
  await reply.fill('Fifty at a time.')
  const write = button(words['Write a review'])
  await write.click()
  await dialog.locator('.pr-review textarea').fill('Ready to try.')
  await button(words['Submit review']).click()
  await button(common['Sending…']).waitFor()
  const edit = button(common.Edit)
  assert.equal(await edit.isDisabled(), true)
  thread('How many rows per page?')
  await app.evaluate(() => globalThis.finishReview())
  await dialog.locator('.pr-review-sent').waitFor()
  await dialog.getByText('How many rows per page?').waitFor()
  assert.equal(await reply.inputValue(), 'Fifty at a time.')
  await edit.click()
  await body.fill('Describe the next page.')
  assert.equal(await write.isDisabled(), true)
  await dialog.locator('.pr-description-edit').getByRole('button', { name: common.Cancel }).click()
  assert.equal(await write.isEnabled(), true)
  assert.equal(await reply.inputValue(), 'Fifty at a time.')
  console.log('all passed')
} finally {
  await closeApp(app)
}
