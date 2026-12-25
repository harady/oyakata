// Checks reviews started from Changes, using a temporary Git repository and a stand-in app-server.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const work = join(userData, 'work')
const codexHome = join(userData, 'codex-home')
const shotsDir = resolve(appDir, '../../.scratch/e2e')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const requests = join(userData, 'reviews.jsonl')
const chatRequests = join(userData, 'turns.jsonl')
const mayReplyReview = join(userData, 'may-reply-review')
const phoneReady = join(userData, 'phone-ready')
const mayReplyChat = join(userData, 'may-reply-chat')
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
const waitFor = async (path) => {
  while (!existsSync(path)) await new Promise((resolve) => setTimeout(resolve, 20))
}
const record = (payload) => appendFileSync(transcript, JSON.stringify({ timestamp: new Date().toISOString(), type: 'response_item', payload }) + '\\n')
createInterface({ input: process.stdin }).on('line', async (input) => {
  const m = JSON.parse(input)
  if (m.method === 'initialize') send({ id: m.id, result: {} })
  if (m.method === 'thread/start' || m.method === 'thread/resume') send({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd } } })
  if (m.method === 'turn/start' || m.method === 'turn/steer') {
    const text = m.params.input.find((item) => item.type === 'text')?.text
    appendFileSync(${JSON.stringify(chatRequests)}, JSON.stringify({ method: m.method, text }) + '\\n')
    if (m.method === 'turn/steer') return
    if (text === 'Disconnect the test agent') {
      const detail = 'x'.repeat(300)
      process.stderr.write('\\x1b[2mThe connection closed.\\x1b[0m\\n\\x1b[31m' + detail + '\\x1b[0m\\n' + 'Details\\n'.repeat(24), () => process.exit(1))
      return
    }
    if (text === 'From phone') await waitFor(${JSON.stringify(phoneReady)})
    if (text === 'Hold a chat turn') await waitFor(${JSON.stringify(mayReplyChat)})
    const turn = { id: 'chat-' + m.id, status: 'inProgress' }
    send({ id: m.id, result: { turn } })
    send({ method: 'turn/started', params: { threadId, turn } })
    record({ type: 'message', role: 'user', id: turn.id + '-user', content: [{ type: 'input_text', text }] })
    record({ type: 'message', role: 'assistant', id: turn.id, content: [{ type: 'output_text', text: 'Answered: ' + text }] })
    send({ method: 'turn/completed', params: { threadId, turn: { ...turn, status: 'completed' } } })
    return
  }
  if (m.method !== 'review/start') return
  appendFileSync(${JSON.stringify(requests)}, JSON.stringify(m.params) + '\\n')
  if (m.params.target.branch === 'rejected-base') {
    send({ id: m.id, error: { code: -32602, message: 'Could not resolve the comparison' } })
    return
  }
  const turn = { id: 'review-' + m.id, status: 'inProgress' }
  const delayed = m.params.target.type === 'uncommittedChanges'
  if (delayed) await waitFor(${JSON.stringify(mayReplyReview)})
  send({ id: m.id, result: { turn, reviewThreadId: threadId } })
  send({ method: 'item/started', params: { threadId, turnId: turn.id, item: { type: 'enteredReviewMode', id: turn.id + '-enter', review: 'changes' } } })
  if (delayed) await waitFor(${JSON.stringify(mayStreamReview)})
  await new Promise((resolve) => setTimeout(resolve, 800))
  const text = { baseBranch: 'Base branch', commit: 'Commit', custom: 'Custom', uncommittedChanges: 'Uncommitted' }[m.params.target.type] + ' review findings'
  const payload = { type: 'message', role: 'assistant', id: turn.id, content: [{ type: 'output_text', text }] }
  record(payload)
  send({ method: 'turn/completed', params: { threadId, turn: { ...turn, status: 'completed' } } })
})
`)

writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_review', vendor: 'codex', cwd: work, title: 'Review session', createdAt: 1, chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_review' } },
    { id: 'wb_away', name: 'Away', layout: { kind: 'pane', id: 'p_2', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: `node '${fake}'` } },
}))

const sentChat = () => existsSync(chatRequests) ? readFileSync(chatRequests, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []
const waitForRequest = async (isReady) => {
  for (let n = 0; n < 200 && !isReady(); n++) await new Promise((resolve) => setTimeout(resolve, 100))
  assert.ok(isReady(), 'The stand-in did not receive the request')
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CODEX_HOME: codexHome },
})
try {
  const page = await app.firstWindow()
  await page.locator('.chat').waitFor()
  await page.waitForFunction(() => document.querySelector('.composer textarea')?.hasAttribute('disabled') === false)
  await page.locator('.pane-head').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(command('Control+Shift+D'))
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
  const box = page.locator('.composer textarea')
  const ask = async (question) => {
    await box.fill(question)
    await box.press('Enter')
    await page.locator('.composer').getByText(question, { exact: true }).waitFor()
  }
  await start.click()
  await waitForRequest(() => existsSync(requests))
  assert.equal(await page.evaluate(() => window.oyakata.codexReview('s_review', null)), 'busy')
  await ask('Question before review starts')
  await page.waitForTimeout(400)
  assert.deepEqual(sentChat(), [], 'a pending review must reserve the next turn')
  writeFileSync(mayReplyReview, '')
  await review.waitFor()
  await page.locator('.composer .stop').waitFor()
  await page.waitForFunction(() => document.querySelector('.changes-review button')?.disabled === true)
  await ask('Question during review')
  const send = (text, source) => page.evaluate(([text, source]) => window.oyakata.streamSend('s_review', text, [], source), [text, source])
  assert.equal(await send('From phone', 'phone'), true)
  await page.waitForTimeout(400)
  assert.deepEqual(sentChat(), [], 'a running review must not receive turn/steer')
  writeFileSync(mayStreamReview, '')
  await page.getByText('Uncommitted review findings', { exact: true }).waitFor()
  await page.getByText('Answered: Question before review starts', { exact: true }).waitFor()
  await page.getByText('Answered: Question during review', { exact: true }).waitFor()
  await waitForRequest(() => sentChat().length === 3)
  assert.deepEqual(sentChat(), [
    { method: 'turn/start', text: 'Question before review starts' },
    { method: 'turn/start', text: 'Question during review' },
    { method: 'turn/start', text: 'From phone' },
  ])

  const show = (name) => page.locator('.workbench', { hasText: name }).first().click()
  const turns = page.locator('.sidebar .side-turn')
  await show('Away')
  writeFileSync(phoneReady, '')
  await turns.waitFor()
  await show('Main')
  await turns.waitFor({ state: 'hidden' })
  console.log('PASS a phone message queued during review keeps its own turn after the review is read')

  await ask('Hold a chat turn')
  await waitForRequest(() => sentChat().length === 4)
  assert.equal(await page.evaluate(() => window.oyakata.codexReview('s_review', null)), 'busy')
  writeFileSync(mayReplyChat, '')
  await page.getByText('Answered: Hold a chat turn', { exact: true }).waitFor()

  await review.click()
  await scope.selectOption('rejected-base')
  await start.click()
  await sidebar.getByRole('alert').filter({ hasText: 'Codex could not start the review.' }).waitFor()
  await show('Away')
  assert.equal(await send('Automatic follow-up', 'mail'), true)
  await page.locator('.sidebar .session.unread', { hasText: 'Review session' }).waitFor()
  assert.equal(await turns.count(), 0, 'a rejected review cannot claim the next automatic message')
  await show('Main')
  if (!await scope.isVisible()) await review.click()
  await scope.selectOption('main')
  await start.click()
  await page.getByText('Base branch review findings', { exact: true }).waitFor()
  const oldSha = git('rev-parse', 'HEAD')
  const instructions = 'Check whether the filter keeps the selected item when results change.'
  await review.click()
  await scope.selectOption({ label: 'Write instructions' })
  const words = sidebar.getByRole('textbox', { name: 'Write instructions' })
  await words.fill('   ')
  assert.ok(await start.isDisabled())
  await words.fill(instructions)
  await sidebar.getByRole('tab', { name: 'Files', exact: true }).click()
  await sidebar.getByRole('tab', { name: 'Changes', exact: true }).click()
  await review.click()
  assert.equal(await words.inputValue(), instructions)
  await show('Away')
  await show('Main')
  if (!await scope.isVisible()) await review.click()
  assert.equal(await words.inputValue(), instructions)

  await scope.selectOption('commit:' + oldSha)
  git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', '-c', 'commit.gpgsign=false', 'commit', '--amend', '-qm', 'Revised sample')
  const sha = git('rev-parse', 'HEAD')
  await sidebar.getByRole('combobox', { name: 'Compare changes with' }).focus()
  const missing = sidebar.getByRole('alert').filter({ hasText: 'This commit is no longer in the list.' })
  await missing.waitFor()
  assert.equal(await scope.inputValue(), 'commit:' + oldSha)
  assert.equal(await scope.locator('option:checked').innerText(), oldSha.slice(0, 8))
  assert.ok(await scope.locator('option:checked').isDisabled())
  assert.ok(await start.isDisabled())
  await sidebar.screenshot({ path: join(shotsDir, 'codex-review-missing.png') })
  await scope.selectOption('')
  assert.equal(await missing.count(), 0)
  assert.ok(await start.isEnabled())
  await scope.selectOption('commit:' + sha)
  assert.equal(await words.count(), 0)
  await sidebar.screenshot({ path: join(shotsDir, 'codex-review-commit.png') })
  await start.click()
  await page.getByText('Commit review findings', { exact: true }).waitFor()
  await review.click()
  await scope.selectOption({ label: 'Write instructions' })
  assert.equal(await words.inputValue(), instructions)
  await sidebar.screenshot({ path: join(shotsDir, 'codex-review-instructions.png') })
  await start.click()
  await page.getByText('Custom review findings', { exact: true }).waitFor()
  const sent = readFileSync(requests, 'utf8').trim().split('\n').map(JSON.parse)
  assert.deepEqual(sent, [
    { threadId: thread, target: { type: 'uncommittedChanges' }, delivery: 'inline' },
    { threadId: thread, target: { type: 'baseBranch', branch: 'rejected-base' }, delivery: 'inline' },
    { threadId: thread, target: { type: 'baseBranch', branch: 'main' }, delivery: 'inline' },
    { threadId: thread, target: { type: 'commit', sha }, delivery: 'inline' },
    { threadId: thread, target: { type: 'custom', instructions }, delivery: 'inline' },
  ])
  assert.equal(git('status', '--porcelain'), status)

  assert.equal(await page.evaluate(() => window.oyakata.codexSetTurnOptions('s_review', { approvalPolicy: 'on-request' })), true)
  await review.click()
  assert.equal(await scope.inputValue(), '')
  await scope.selectOption({ label: 'Write instructions' })
  assert.equal(await words.inputValue(), '')
  await scope.selectOption('')
  await start.click()
  await sidebar.getByRole('alert').filter({ hasText: 'Use the selected permissions in a chat turn before starting a review.' }).waitFor()
  assert.equal(readFileSync(requests, 'utf8').trim().split('\n').length, 5)
  console.log('PASS Changes reviews serialize with chat input, preserve its order and show the chosen scope findings')

  await box.fill('Disconnect the test agent')
  await box.press('Enter')
  const stopped = page.locator('.composer-stopped')
  await stopped.waitFor()
  const restart = page.getByRole('button', { name: 'Restart', exact: true })
  await restart.waitFor()
  await stopped.getByText('Codex is not running. Click Restart above the chat.').waitFor()
  const detail = stopped.locator('.composer-error')
  const output = await detail.textContent()
  assert.ok(output.startsWith('The connection closed.\n' + 'x'.repeat(300) + '\n'))
  assert.ok(!output.includes('\x1b'), 'terminal formatting must not reach the chat')
  assert.ok(await stopped.evaluate((note) => {
    const message = note.firstElementChild.getBoundingClientRect()
    const log = note.querySelector('.composer-error')
    const panel = log.getBoundingClientRect()
    return message.bottom <= panel.top && Math.abs(message.width - panel.width) < 1 &&
      log.scrollWidth <= log.clientWidth && log.scrollHeight > log.clientHeight
  }), 'the message and wrapped diagnostic use the same width in a vertical stack')
  const { x, y, width, height } = await stopped.boundingBox()
  const area = { x: Math.ceil(x), y: Math.ceil(y), width: Math.floor(width), height: Math.floor(height) }
  const stoppedPng = await app.evaluate(async ({ BrowserWindow }, area) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await contents.capturePage(area)).toPNG().toString('base64')
  }, area)
  writeFileSync(join(shotsDir, 'codex-stopped-message.png'), Buffer.from(stoppedPng, 'base64'))
  await restart.click()
  await page.waitForFunction(() => document.querySelector('.composer textarea')?.hasAttribute('disabled') === false)
  assert.equal(await stopped.count(), 0)
  console.log('PASS a stopped agent shows a readable plain-text diagnostic and can be restarted')
} finally {
  await app.close().catch(() => {})
}
