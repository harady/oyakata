// End-to-end check of a person's own review of a pull request, from its view: comments on lines kept
// until they are sent, everything shown before it goes, one request for one press, GitHub's own
// words when it refuses, new commits told before anything is sent, an answer that was lost, and what
// is still being written, also across a restart.
//
//   pnpm build && pnpm e2e pr-review
//
// Runs hidden like layout.e2e.mjs. GitHub is stood in for by files; nothing is sent anywhere.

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
const projectPulls = join(userData, 'project-pulls.json')
const listedPulls = (asked, open = true) => writeFileSync(projectPulls, JSON.stringify({ login: 'me', pulls: [...(open ? [[8, 'Faster start', asked]] : []), [9, 'New icons', true]].map(([number, title, mine]) => ({ number, title,
  url: `https://github.com/example/app/pull/${number}`, isDraft: false, author: { login: 'bea' }, headRefName: `feature/${number}`, baseRefName: 'main', isCrossRepository: false,
  updatedAt: '2026-12-01T00:00:00Z', reviewDecision: '', reviewRequests: mine ? [{ login: 'me' }] : [], statusCheckRollup: [] })) }))
listedPulls(true)
// What GitHub's search for one's own, and those asking for one's review, gives the items' page: nothing here.
const personal = join(userData, 'personal.json')
writeFileSync(personal, JSON.stringify({ data: { mine: { nodes: [] }, asked: { nodes: [] } } }))
const view = join(userData, 'view.json')
writeFileSync(view, JSON.stringify({ 7: { comments: [], reviews: [] }, 8: { comments: [], reviews: [] } }))
const [FIRST, SECOND] = ['a'.repeat(40), 'b'.repeat(40)]
const parts = join(userData, 'parts.json')
const files = (head, patch) => writeFileSync(parts, JSON.stringify({ commits: [], files: [
  // GitHub names an older commit for a deleted file: it says nothing of the head.
  { filename: 'src/gone.ts', status: 'removed', additions: 0, deletions: 1, patch: '@@ -1 +0,0 @@\n-gone', contents_url: `https://api.github.com/repos/example/app/contents/src%2Fgone.ts?ref=${'d'.repeat(40)}` },
  { filename: 'src/loader.ts', status: 'modified', additions: 2, deletions: 1, patch, contents_url: `https://api.github.com/repos/example/app/contents/src%2Floader.ts?ref=${head}` },
] }))
files(FIRST, '@@ -1,3 +1,4 @@\n const a = 1\n-const b = 2\n+const b = 3\n+const c = 4\n export { a }')
const github = join(userData, 'review.json')
const standing = (o = {}, more = {}) => writeFileSync(github, JSON.stringify({ answer: { data: { viewer: { login: 'me' }, repository: { pullRequest: {
  headRefOid: FIRST, state: 'OPEN', author: { login: 'bea' }, reviews: { nodes: [] }, ...o } } } }, ...more }))
standing()
const lineComments = join(userData, 'line-comments.json')
writeFileSync(lineComments, JSON.stringify({ login: 'me', resolved: [], comments: [] }))
const land = join(userData, 'land.json')
writeFileSync(land, JSON.stringify({ login: 'me', repo: { full_name: 'example/app', default_branch: 'main', delete_branch_on_merge: false, permissions: { push: true }, allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: false },
  pull: { number: 8, state: 'open', merged: false, draft: false, title: 'Faster start', mergeable_state: 'clean', head: { ref: 'feature/8', sha: FIRST, repo: { full_name: 'example/app' } }, base: { ref: 'main', repo: { full_name: 'example/app' } }, user: { login: 'bea' } } }))
const sent = () => existsSync(github + '.writes') ? readFileSync(github + '.writes', 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_loader', vendor: 'shell', cwd: loader, title: 'Loader work', createdAt: 1, existingWorktree: { root: repo, path: loader, branch: 'feature/loader' } },
    { id: 's_notes', vendor: 'shell', cwd: userData, title: 'Notes', createdAt: 2 }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_loader', tabs: ['s_loader', 's_notes'] } }],
  activeWorkbenchId: 'wb',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 10_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn()) return true
  return false
}
const launch = () => electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_PULL_REQUEST_VIEW: view,
    OYAKATA_E2E_PULL_REQUEST_PARTS: parts, OYAKATA_E2E_PULL_REQUEST_REVIEW: github, OYAKATA_E2E_PULL_REQUEST_LAND: land, OYAKATA_E2E_REVIEW_COMMENTS: lineComments, OYAKATA_E2E_PULL_REQUEST_CHECKS: '', OYAKATA_E2E_PROJECT_PULL_REQUESTS: projectPulls, OYAKATA_E2E_PERSONAL_PULL_REQUESTS: personal },
})
let app = await launch()
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  const row = page.locator('.sidebar .session', { hasText: 'Loader work' })
  await row.locator('.s-pr').waitFor({ timeout: 30_000 })
  const dialog = page.locator('.pr-activity')
  const open = async () => {
    await row.click({ button: 'right' })
    await page.getByText('Open pull request #7', { exact: true }).click()
    await dialog.waitFor()
  }
  const form = dialog.locator('.pr-review')
  const write = dialog.getByRole('button', { name: /^Write a review/ })
  const submit = form.getByRole('button', { name: 'Submit review' })
  const words = form.getByRole('textbox', { name: 'What you think of the whole' })
  const add = dialog.locator('.diff-note.editing').getByRole('button', { name: 'Add to the review' })
  const tab = (name) => dialog.getByRole('tab', { name })
  const openFile = async () => {
    await tab('Files changed').click()
    const file = dialog.locator('.pr-file-row', { hasText: 'src/loader.ts' })
    if ((await file.getAttribute('aria-expanded')) !== 'true') await file.click()
  }

  await open()
  await openFile()
  check('a removed line takes no comment, the others do', (await dialog.locator('.diff-note-add').count()) === 4, await dialog.locator('.diff-note-add').count())
  await dialog.getByRole('button', { name: 'Comment on line 3' }).click()
  await dialog.getByRole('textbox', { name: 'Comment', exact: true }).fill('Why four?')
  await add.click()
  check('a comment waits under its line, and is counted', (await dialog.locator('.diff-line .diff-note').innerText()).includes('Not sent yet') && (await write.innerText()) === 'Write a review (1)')

  // Closed and opened again: the draft is still there.
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await open()
  check('the draft is kept when the view is closed', (await write.innerText()) === 'Write a review (1)')
  await write.click()
  await until(() => submit.isEnabled())
  const shown = await form.innerText()
  check('all that will be sent is shown, and who sends it', shown.includes('src/loader.ts:3') && shown.includes('const c = 4') && shown.includes('Why four?') && shown.includes('@me'), shown.replace(/\s+/g, ' '))
  await words.fill('Nearly there')
  await form.getByRole('radio', { name: 'Request changes' }).check()
  await openFile()
  await captureWindow(app, join(shotsDir, 'pr-review-form.png'))
  check('nothing is sent before the button is pressed', sent().length === 0)

  // GitHub refuses: its own words, and the draft stays.
  standing({}, { refuse: JSON.stringify({ message: 'Unprocessable Entity', errors: ['User can only have one pending review per pull request'] }) })
  await submit.click()
  const alert = form.getByRole('alert')
  await alert.waitFor()
  check('a refusal is told in GitHub’s words, and nothing written is lost', (await alert.innerText()).includes('User can only have one pending review per pull request') && (await words.inputValue()) === 'Nearly there', await alert.innerText())

  // New commits since the files were read.
  standing({ headRefOid: SECOND })
  const before = sent().length
  await submit.click()
  await form.getByText('Show the latest changes').waitFor()
  check('new commits stop it before anything is sent', sent().length === before && (await submit.isDisabled()))
  await captureWindow(app, join(shotsDir, 'pr-review-new-commits.png'))
  files(SECOND, '@@ -1,3 +1,4 @@\n const a = 1\n-const b = 2\n+const b = 3\n+const c = 5\n export { a }')
  await form.getByRole('button', { name: 'Show the latest changes' }).click()
  await form.getByText('This line has changed since').waitFor()
  check('a comment whose line changed is pointed out, and holds the review', await submit.isDisabled())
  await form.getByRole('button', { name: 'Remove' }).click()
  await openFile()
  await dialog.getByRole('button', { name: 'Comment on line 3' }).click()
  await dialog.getByRole('textbox', { name: 'Comment', exact: true }).fill('Why five?')
  await add.click()
  await until(() => submit.isEnabled())

  // The answer is lost, but the review got there. Pressed twice, as one does.
  standing({ headRefOid: SECOND }, { lose: 'after' })
  await submit.dblclick()
  await dialog.getByText('Review sent.').waitFor()
  const last = sent().slice(before)
  check('a review whose answer was lost is found on GitHub, and sent once', last.length === 1, `${last.length}`)
  check('it is one request about the commit that was seen', JSON.stringify(last[0]) === JSON.stringify({ commit_id: SECOND, event: 'REQUEST_CHANGES', body: 'Nearly there', comments: [{ path: 'src/loader.ts', line: 3, side: 'RIGHT', body: 'Why five?' }] }), JSON.stringify(last[0]))
  check('the draft is gone once sent', (await write.innerText()) === 'Write a review' && !(await page.evaluate(() => localStorage.getItem('oyakata.reviewDrafts')) ?? '').includes('Nearly'))

  // The answer is lost and the review is not there: said so, and the next press sends it.
  await write.click()
  await form.getByRole('radio', { name: 'Approve' }).check()
  await until(() => submit.isEnabled())
  check('an approval needs no words', await submit.isEnabled())
  standing({ headRefOid: SECOND }, { lose: 'before' })
  await submit.click()
  await alert.waitFor()
  check('one that did not arrive is told so', (await alert.innerText()).includes('the review is not there'), await alert.innerText())
  await submit.click()
  await dialog.getByText('Review sent.').waitFor()
  check('and goes with the next press', sent().slice(before + 1).map((s) => s.event).join() === 'APPROVE,APPROVE')

  // A comment being written over, or a new one, is not in the draft yet: the review waits for it.
  await openFile()
  await dialog.getByRole('button', { name: 'Comment on line 3' }).click()
  const box = dialog.getByRole('textbox', { name: 'Comment', exact: true })
  await box.fill('Old words')
  await write.click()
  await words.fill('With a comment')
  const waits = form.getByText('A comment is still being written')
  await waits.waitFor()
  check('a review waits for a new comment that is not added yet', await submit.isDisabled())
  await form.getByRole('button', { name: 'Add to the review' }).click()
  await until(() => submit.isEnabled())
  await form.getByRole('button', { name: 'Edit' }).click()
  await box.fill('New words')
  await waits.waitFor()
  check('and for one being written over', await submit.isDisabled())
  check('its words show where its box is not', (await dialog.locator('.diff-line .diff-note-body').innerText()) === 'New words')
  await form.locator('.diff-note.editing').getByRole('button', { name: 'Save', exact: true }).click()
  await until(() => submit.isEnabled())
  const edited = sent().length
  await submit.click()
  await dialog.getByText('Review sent.').waitFor()
  check('what was saved is what is sent', sent().length === edited + 1 && sent().at(-1).comments[0].body === 'New words' && await waits.count() === 0)

  // Several lines: the + dragged over them, or another pressed with Shift; and a suggestion of other words for them.
  await openFile()
  const plus = (n) => dialog.getByRole('button', { name: 'Comment on line ' + n, exact: true })
  const chosen = () => dialog.locator('.diff-line.chosen').count()
  const centre = async (of) => {
    const at = await of.boundingBox()
    return [at.x + at.width / 2, at.y + at.height / 2]
  }
  await plus(2).scrollIntoViewIfNeeded()
  await page.mouse.move(...await centre(plus(2)))
  await page.mouse.down()
  await page.mouse.move(...await centre(plus(3)), { steps: 4 })
  check('the lines show as chosen while the + is dragged over them', await until(async () => await chosen() === 2))
  await captureWindow(app, join(shotsDir, 'pr-review-choosing.png'))
  await page.mouse.up()
  const openBox = dialog.locator('.diff-note.editing')
  await openBox.getByText('Lines 2 to 3', { exact: true }).waitFor()
  check('the box opens under the last of them, once', await dialog.locator('.diff-line', { hasText: 'const c = 5' }).locator('.diff-note.editing').count() === 1 && await openBox.count() === 1)
  await box.fill('Like this?')
  await openBox.getByRole('button', { name: 'Add a suggestion' }).click()
  const suggested = (...code) => ['Like this?', '```suggestion', ...code, '```', ''].join('\n')
  check('a suggestion begins with the lines as they are', await box.inputValue() === suggested('const b = 3', 'const c = 5'), JSON.stringify(await box.inputValue()))
  await plus(1).focus()
  await page.keyboard.press('Shift+Enter')
  await openBox.getByText('Lines 1 to 3', { exact: true }).waitFor()
  check('another + with Shift takes its line in, by the keyboard too, and the suggestion follows', await box.inputValue() === suggested('const a = 1', 'const b = 3', 'const c = 5') && await chosen() === 3 && await openBox.count() === 1)
  await plus(2).click({ modifiers: ['Shift'] })
  await openBox.getByText('Lines 1 to 2', { exact: true }).waitFor()
  check('or leaves some out', await box.inputValue() === suggested('const a = 1', 'const b = 3'))
  await box.fill(suggested('const a = 1', 'const b = 30'))
  await captureWindow(app, join(shotsDir, 'pr-review-lines.png'))
  await add.click()
  check('what waits says which lines it is on', (await dialog.locator('.diff-line .diff-note-line').innerText()) === 'Lines 1 to 2 · Not sent yet')
  // Kept as the rest of the draft is.
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await open()
  await openFile()
  await write.click()
  await form.getByText('src/loader.ts:1-2').waitFor()
  await until(() => submit.isEnabled())
  await captureWindow(app, join(shotsDir, 'pr-review-lines-form.png'))
  // A push that moves the lines down: it is not sent about others that have their numbers now.
  const third = 'c'.repeat(40)
  const beforeShift = sent().length
  standing({ headRefOid: third })
  files(third, '@@ -1,3 +1,5 @@\n+// Loads\n const a = 1\n-const b = 2\n+const b = 3\n+const c = 5\n export { a }')
  await submit.click()
  await form.getByRole('button', { name: 'Show the latest changes' }).click()
  await form.getByText('These lines have changed since').waitFor()
  check('several lines that a push moved hold the review, and nothing was sent', await submit.isDisabled() && sent().length === beforeShift)
  standing({ headRefOid: SECOND })
  files(SECOND, '@@ -1,3 +1,4 @@\n const a = 1\n-const b = 2\n+const b = 3\n+const c = 5\n export { a }')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await open()
  await openFile()
  await write.click()
  await until(() => submit.isEnabled())
  await submit.click()
  await dialog.getByText('Review sent.').waitFor()
  check('it goes with its first and last line', JSON.stringify(sent().at(-1).comments) === JSON.stringify([{ path: 'src/loader.ts', start_line: 1, start_side: 'RIGHT', line: 2, side: 'RIGHT',
    body: suggested('const a = 1', 'const b = 30').trim() }]), JSON.stringify(sent().at(-1).comments))

  // The view is closed while a review is on its way, and opened again.
  await openFile()
  await dialog.getByRole('button', { name: 'Comment on line 3' }).click()
  await dialog.getByRole('textbox', { name: 'Comment', exact: true }).fill('Sent slowly')
  await add.click()
  await write.click()
  await until(() => submit.isEnabled())
  standing({ headRefOid: SECOND }, { wait: 4000 })
  const slow = sent().length
  await submit.click()
  await until(() => sent().length === slow + 1)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await open()
  await write.click()
  check('opened again meanwhile, it is still being sent', await form.getByRole('button', { name: 'Sending…' }).isDisabled() && await form.getByRole('button', { name: 'Remove' }).isDisabled())
  await openFile()
  await dialog.getByRole('button', { name: 'Comment on line 4' }).click()
  await dialog.getByRole('textbox', { name: 'Comment', exact: true }).fill('Written meanwhile')
  await add.click()
  await dialog.getByText('Review sent.').waitFor()
  check('it was sent once, and only what was written meanwhile is left', sent().length === slow + 1 && (await write.innerText()) === 'Write a review (1)' && !JSON.stringify(sent().at(-1)).includes('meanwhile'))
  await write.click()
  check('that is what the next one has', (await form.innerText()).includes('Written meanwhile') && !(await form.innerText()).includes('Sent slowly'))
  await form.getByRole('button', { name: 'Remove' }).click()

  // An answer that stayed unknown, then other words: the first review is told of before another goes.
  await words.fill('First words')
  await until(() => submit.isEnabled())
  const lostAt = sent().length
  standing({ headRefOid: SECOND }, { lose: 'before' })
  await submit.click()
  await alert.waitFor()
  standing({ headRefOid: SECOND, reviews: { nodes: [{ databaseId: 77, state: 'COMMENTED', body: 'First words', author: { login: 'me' } }] } })
  await words.fill('Other words')
  await submit.click()
  await form.getByText('did arrive').waitFor()
  check('a review that did arrive is told of before other words go', sent().length === lostAt + 1)
  await words.fill('')

  // New commits while Files changed was not opened: the next press waits for a look at them too.
  await page.keyboard.press('Escape')
  await open()
  await write.click()
  await words.fill('Unseen')
  await until(() => submit.isEnabled())
  standing({ headRefOid: FIRST })
  await submit.click()
  await form.getByText('Show the latest changes').waitFor()
  check('new commits hold a review written without opening the files', await submit.isDisabled() && sent().length === lostAt + 1)
  files(FIRST, '@@ -1,3 +1,4 @@\n const a = 1\n-const b = 2\n+const b = 3\n+const c = 4\n export { a }')
  await form.getByRole('button', { name: 'Show the latest changes' }).click()
  check('and let it go once they were shown', await until(() => submit.isEnabled()))
  await words.fill('')
  files(SECOND, '@@ -1,3 +1,4 @@\n const a = 1\n-const b = 2\n+const b = 3\n+const c = 5\n export { a }')

  // The person's own pull request.
  standing({ headRefOid: SECOND, author: { login: 'Me' } })
  await page.keyboard.press('Escape')
  await open()
  await write.click()
  await form.getByText('This is your own pull request').waitFor()
  check('one’s own takes only comments', (await form.getByRole('radio', { name: 'Approve' }).isDisabled()) && (await form.getByRole('radio', { name: 'Request changes' }).isDisabled()) && (await submit.isDisabled()))
  await words.fill('A note on my own')
  check('and a comment can be sent', await until(() => submit.isEnabled()))
  await words.fill('')

  // A comment still in its box is kept: when another line is taken, when the view is closed, and across a restart.
  standing({ headRefOid: SECOND })
  await openFile()
  await dialog.getByRole('button', { name: 'Comment on line 3' }).click()
  await box.fill('Half written')
  await dialog.getByRole('button', { name: 'Comment on line 4' }).click()
  check('another line has a box of its own, and the first keeps its words', (await box.count()) === 2 && (await box.first().inputValue()) === 'Half written' && (await box.last().inputValue()) === '')
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click()
  await dialog.waitFor({ state: 'detached' })
  await open()
  check('closed and opened again, it is counted', (await write.innerText()) === 'Write a review (1)')
  // The answer to a review is lost, and the app is closed before it is known whether it arrived.
  await write.click()
  await form.getByText('· Still being written').waitFor()
  await captureWindow(app, join(shotsDir, 'pr-review-unsaved.png'))
  await form.getByRole('button', { name: 'Add to the review' }).click()
  await openFile()
  await dialog.getByRole('button', { name: 'Comment on line 4' }).click()
  await box.fill('For the next one')
  await dialog.locator('.diff-note.editing').getByRole('button', { name: 'Cancel' }).click()
  await words.fill('Sent as it closed')
  await until(() => submit.isEnabled())
  standing({ headRefOid: SECOND }, { wait: 60_000 })
  const closing = sent().length
  await submit.click()
  await until(() => sent().length === closing + 1)
  await openFile()
  await dialog.getByRole('button', { name: 'Comment on line 4' }).click()
  await box.fill('Written as it closed')
  await new Promise((r) => setTimeout(r, 1500))
  await closeApp(app)

  // It did arrive.
  standing({ headRefOid: SECOND, reviews: { nodes: [{ databaseId: 88, state: 'COMMENTED', body: 'Sent as it closed', author: { login: 'me' }, comments: { totalCount: 1, nodes: [{ body: 'Half written' }] } }] } })
  app = await launch()
  const again = await app.firstWindow()
  again.setDefaultTimeout(10_000)
  const row2 = again.locator('.sidebar .session', { hasText: 'Loader work' })
  await row2.locator('.s-pr').waitFor({ timeout: 30_000 })
  await row2.click({ button: 'right' })
  await again.getByText('Open pull request #7', { exact: true }).click()
  const form2 = again.locator('.pr-review')
  await again.getByRole('button', { name: /^Write a review/ }).click()
  await form2.getByText('· Still being written').waitFor()
  check('after a restart the draft is there, with the comment still being written', (await form2.innerText()).includes('Half written') && (await form2.innerText()).includes('Written as it closed') &&
    (await form2.getByRole('textbox', { name: 'What you think of the whole' }).inputValue()) === 'Sent as it closed')
  await form2.getByRole('button', { name: 'Cancel' }).click()
  const submit2 = form2.getByRole('button', { name: 'Submit review' })
  await until(() => submit2.isEnabled())
  await submit2.click()
  await again.getByText('Review sent.').waitFor()
  check('a review that was on its way as the app closed is looked for, not sent again', sent().length === closing + 1, sent().length - closing)

  // The same pull request in two windows: one draft, and what one sent is not still to send in the other.
  await again.keyboard.press('Escape')
  await again.locator('.pr-activity').waitFor({ state: 'detached' })
  const opened = app.waitForEvent('window', { timeout: 15_000 })
  await again.locator('.pane .tab', { hasText: 'Loader work' }).click({ button: 'right' })
  await again.getByRole('menu', { name: 'Tab', exact: true }).getByText('Move to new window', { exact: true }).click()
  const other = await opened
  other.setDefaultTimeout(10_000)
  await other.locator('.pane .tab').first().waitFor()
  for (const p of [again, other]) {
    const its = p.locator('.sidebar .session', { hasText: 'Loader work' })
    await its.locator('.s-pr').waitFor({ timeout: 30_000 })
    await its.click({ button: 'right' })
    await p.getByText('Open pull request #7', { exact: true }).click()
    await p.getByRole('button', { name: /^Write a review/ }).click()
  }
  const formOf = (p) => p.locator('.pr-review')
  const wordsOf = (p) => formOf(p).getByRole('textbox', { name: 'What you think of the whole' })
  await wordsOf(again).fill('From the first window')
  check('what is written in one window shows in the other', await until(async () => (await wordsOf(other).inputValue()) === 'From the first window'), await wordsOf(other).inputValue())
  await wordsOf(other).fill('From the first window, and the second')
  check('and the other way', await until(async () => (await wordsOf(again).inputValue()).endsWith('and the second')), await wordsOf(again).inputValue())
  // Start editing a line in the first window while the second is sending it.
  await again.getByRole('tab', { name: 'Files changed' }).click()
  const loaderRow = again.locator('.pr-file-row', { hasText: 'src/loader.ts' })
  if ((await loaderRow.getAttribute('aria-expanded')) !== 'true') await loaderRow.click()
  await again.getByRole('button', { name: 'Comment on line 3' }).click()
  const editing = again.getByRole('textbox', { name: 'Comment', exact: true })
  await editing.fill('Original comment')
  await again.locator('.diff-note.editing').getByRole('button', { name: 'Add to the review' }).click()
  await formOf(again).getByText('Original comment').waitFor()
  await formOf(other).getByText('Original comment').waitFor()
  standing({ headRefOid: SECOND }, { wait: 4000 })
  const submitOf = (p) => formOf(p).getByRole('button', { name: 'Submit review' })
  await until(() => submitOf(other).isEnabled())
  const two = sent().length
  await submitOf(other).click()
  await until(() => sent().length === two + 1)
  await formOf(again).getByRole('button', { name: 'Edit' }).click()
  await editing.fill('New words for the same line')
  await other.getByText('Review sent.').waitFor()
  check('sent in one, it is no longer to send in the other', sent().length === two + 1 && await until(async () => (await wordsOf(again).inputValue()) === '') && await submitOf(again).isDisabled())
  check('the unfinished edit in the first window survives the submission', (await formOf(again).innerText()).includes('New words for the same line') &&
    (await formOf(again).innerText()).includes('Still being written') && sent().at(-1).comments[0].body === 'Original comment')

  // From the repository's list: one reviewed no longer waits there.
  await other.getByRole('dialog', { name: 'Pull request #7' }).getByRole('button', { name: 'Close', exact: true }).first().click()
  await other.locator('.sidebar .session', { hasText: 'Loader work' }).click({ button: 'right' })
  await other.getByRole('menuitem', { name: 'GitHub', exact: true }).hover()
  await other.getByText('List of pull requests…', { exact: true }).click()
  const list = other.locator('.items-page')
  const asked = list.locator('.items-narrow').getByRole('button', { name: /^Review requested/ })
  const rowOf = (n) => list.locator('.items-row').filter({ has: other.locator('.item-mark', { hasText: new RegExp(`#${n}$`) }) })
  await rowOf(8).locator('.items-pick').click()
  check('the list counts those that wait for a review', await until(async () => (await asked.innerText()) === 'Review requested 2'), await asked.innerText())
  await rowOf(8).getByRole('button', { name: 'Show pull request' }).click()
  await other.getByRole('button', { name: 'Write a review', exact: true }).click()
  await formOf(other).getByRole('radio', { name: 'Approve' }).check()
  standing({ headRefOid: SECOND })
  await until(() => submitOf(other).isEnabled())
  listedPulls(false)
  await submitOf(other).click()
  await other.getByText('Review sent.').waitFor()
  const eight = other.getByRole('dialog', { name: 'Pull request #8', exact: true })
  check('its conversation is there once it was reviewed', await until(async () => !(await eight.innerText()).includes('Loading…')) && !(await eight.innerText()).includes('There is no such pull request'), await eight.innerText())
  // Merged from the same view: it has no worktree, and no session, here.
  await captureWindow(app, join(shotsDir, 'pr-review-sent.png'))
  // Someone pushes after the review: what was not looked at is not merged.
  const later = JSON.parse(readFileSync(land, 'utf8'))
  later.pull.head.sha = third
  writeFileSync(land, JSON.stringify(later))
  files(third, '@@ -1,3 +1,5 @@\n+// Loads\n const a = 1\n-const b = 2\n+const b = 3\n+const c = 5\n export { a }')
  const writes = () => (existsSync(land + '.writes') ? readFileSync(land + '.writes', 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
  await eight.getByRole('button', { name: 'Merge pull request…' }).click()
  const merging = other.getByRole('dialog', { name: 'Merge pull request #8' })
  await merging.getByText('This will merge it on GitHub as @me using gh.').waitFor()
  await merging.getByText('The pull request has new commits. Look at them before merging.').waitFor()
  check('with commits pushed since the review, it cannot be merged', await merging.getByRole('button', { name: 'Create a merge commit' }).isDisabled() && writes().length === 0)
  await captureWindow(app, join(shotsDir, 'pr-review-merge-newer.png'))
  await merging.getByRole('button', { name: 'Show the latest changes' }).click()
  check('they are shown instead', await until(async () => await eight.getByRole('tab', { name: 'Files changed' }).getAttribute('aria-selected') === 'true' && (await eight.innerText()).includes('src/loader.ts')) && await merging.count() === 0)
  await eight.getByRole('button', { name: 'Merge pull request…' }).click()
  await merging.getByText('This will merge it on GitHub as @me using gh.').waitFor()
  check('looked at, they are no longer in the way', await merging.getByRole('alert').count() === 0)
  check('deleting its branch on GitHub is offered, and not chosen beforehand', !(await merging.getByRole('checkbox', { name: /^Delete feature\/8 on GitHub/ }).isChecked()))
  await captureWindow(app, join(shotsDir, 'pr-review-merge.png'))
  listedPulls(false, false)
  await merging.getByRole('button', { name: 'Create a merge commit' }).click()
  await eight.getByText('Pull request #8 merged').waitFor()
  const merged = writes()
  check('one press merges it, once, at the commit that was shown', merged.length === 1 && merged[0].merge === 'repos/example/app/pulls/8' && merged[0].head === third, JSON.stringify(merged))
  check('the view says so, and offers neither again', await merging.count() === 0 && await eight.getByRole('button', { name: /^(Write a review|Merge pull request)/ }).count() === 0)
  check('its × has the keyboard', await until(() => eight.getByRole('button', { name: 'Close', exact: true }).first().evaluate((b) => b === document.activeElement)))
  await captureWindow(app, join(shotsDir, 'pr-review-merged.png'))
  await eight.getByRole('button', { name: 'Close', exact: true }).first().click()
  check('and it leaves the list', await until(async () => (await rowOf(8).count()) === 0), await list.innerText())
  check('once one is reviewed, the list is read again by itself', await until(async () => (await asked.innerText()) === 'Review requested 1'), await list.innerText())
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
