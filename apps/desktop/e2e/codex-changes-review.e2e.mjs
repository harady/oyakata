// Checks reviews started from Changes, using a temporary Git repository and a stand-in app-server.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const work = join(userData, 'work')
const codexHome = join(userData, 'codex-home')
const shotsDir = resolve(appDir, '../../.scratch/e2e')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const requests = join(userData, 'reviews.jsonl')
const mayStreamReview = join(userData, 'may-stream-review')
const fake = join(userData, 'fake-codex.mjs')
const thread = '0a0b0c0d-1111-7222-8333-944455566677'
mkdirSync(work, { recursive: true })
mkdirSync(shotsDir, { recursive: true })
const git = (...args) => execFileSync('git', args, { cwd: work, windowsHide: true }).toString().trim()
git('init', '-q', '-b', 'main')
writeFileSync(join(work, 'sample.txt'), 'original\n')
git('add', 'sample.txt')
git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Initial version')
git('branch', 'rejected-base')
git('switch', '-qc', 'feature/example')
writeFileSync(join(work, 'sample.txt'), 'edited\n')
const status = git('status', '--porcelain')

writeFileSync(fake, `
import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
const threadId = '${thread}'
const dir = join(process.env.CODEX_HOME, 'sessions', '2026', '12', '01')
mkdirSync(dir, { recursive: true })
const transcript = join(dir, 'rollout-2026-12-01T01-00-00-' + threadId + '.jsonl')
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n')
for await (const input of createInterface({ input: process.stdin })) {
  const m = JSON.parse(input)
  if (m.method === 'initialize') send({ id: m.id, result: {} })
  if (m.method === 'thread/start') send({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd } } })
  if (m.method !== 'review/start') continue
  appendFileSync(${JSON.stringify(requests)}, JSON.stringify(m.params) + '\\n')
  if (m.params.target.branch === 'rejected-base') {
    send({ id: m.id, error: { code: -32602, message: 'Could not resolve the comparison' } })
    continue
  }
  const turn = { id: 'review-' + m.id, status: 'inProgress' }
  send({ id: m.id, result: { turn, reviewThreadId: threadId } })
  if (m.params.target.type === 'uncommittedChanges') {
    while (!existsSync(${JSON.stringify(mayStreamReview)})) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
  send({ method: 'item/started', params: { threadId, turnId: turn.id, item: { type: 'enteredReviewMode', id: turn.id + '-enter', review: 'changes' } } })
  await new Promise((resolve) => setTimeout(resolve, 800))
  const text = m.params.target.type === 'baseBranch' ? 'Base branch review findings' : 'Uncommitted review findings'
  const payload = { type: 'message', role: 'assistant', id: turn.id, content: [{ type: 'output_text', text }] }
  appendFileSync(transcript, JSON.stringify({ timestamp: new Date().toISOString(), type: 'response_item', payload }) + '\\n')
  send({ method: 'turn/completed', params: { threadId, turn: { ...turn, status: 'completed' } } })
}
`)

writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_review', vendor: 'codex', cwd: work, title: 'Review session', createdAt: 1, chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_review' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: `node '${fake}'` } },
}))

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CODEX_HOME: codexHome },
})
try {
  const page = await app.firstWindow()
  await page.locator('.chat').waitFor()
  await page.waitForFunction(() => document.querySelector('.composer textarea')?.hasAttribute('disabled') === false)
  await page.locator('.changes-chip').click()
  const sidebar = page.locator('.right-side')
  const review = sidebar.getByRole('button', { name: 'Review with Codex' })
  const start = sidebar.getByRole('button', { name: 'Start review' })
  const scope = sidebar.getByRole('combobox', { name: 'Review scope' })

  await review.click()
  await scope.waitFor()
  assert.equal(await scope.inputValue(), '')
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await contents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, 'codex-changes-review.png'), Buffer.from(png, 'base64'))
  await start.click()
  await review.waitFor()
  assert.equal(await page.evaluate(() => window.oyakata.codexReview('s_review', null)), 'busy')
  assert.equal(readFileSync(requests, 'utf8').trim().split('\n').length, 1)
  writeFileSync(mayStreamReview, '')
  await page.locator('.composer .stop').waitFor()
  await page.waitForFunction(() => document.querySelector('.changes-review button')?.disabled === true)
  await page.getByText('Uncommitted review findings', { exact: true }).waitFor()

  await review.click()
  await scope.selectOption('rejected-base')
  await start.click()
  await sidebar.getByRole('alert').filter({ hasText: 'Codex could not start the review.' }).waitFor()
  await scope.selectOption('main')
  await start.click()
  await page.getByText('Base branch review findings', { exact: true }).waitFor()
  const sent = readFileSync(requests, 'utf8').trim().split('\n').map(JSON.parse)
  assert.deepEqual(sent, [
    { threadId: thread, target: { type: 'uncommittedChanges' }, delivery: 'inline' },
    { threadId: thread, target: { type: 'baseBranch', branch: 'rejected-base' }, delivery: 'inline' },
    { threadId: thread, target: { type: 'baseBranch', branch: 'main' }, delivery: 'inline' },
  ])
  assert.equal(git('status', '--porcelain'), status)

  assert.equal(await page.evaluate(() => window.oyakata.codexSetTurnOptions('s_review', { approvalPolicy: 'on-request' })), true)
  await review.click()
  await start.click()
  await sidebar.getByRole('alert').filter({ hasText: 'Use the selected permissions in a chat turn before starting a review.' }).waitFor()
  assert.equal(readFileSync(requests, 'utf8').trim().split('\n').length, 3)
  console.log('PASS Changes sends each chosen scope inline, shows the findings and preserves the checkout and pending policy')
} finally {
  await app.close().catch(() => {})
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}
