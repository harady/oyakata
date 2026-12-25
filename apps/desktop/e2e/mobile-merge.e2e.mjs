// End-to-end check of reviewing and merging a session's pull request from the phone's page: its screen says what
// goes where, how the checks stand and as whom; it is asked for once however often it is pressed;
// one that is not what was shown any more is not merged; and with no answer the screen says that it
// is not known and offers to look, not to press again. A review whose answer was lost is found on
// GitHub when it is sent again, not sent twice. GitHub is a stand-in; nothing is written to it.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/mobile-merge.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
mkdirSync(shotsDir, { recursive: true })
const port = 20000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`

const repo = join(userData, 'web')
mkdirSync(repo)
const git = (...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, windowsHide: true, stdio: 'ignore' })
git('init', '-q', '-b', 'main')
git('commit', '-q', '--allow-empty', '-m', 'first')
git('switch', '-q', '-c', 'feature/page')
const url = 'https://github.com/example/web/pull/7'
const pulls = join(userData, 'pulls.json')
writeFileSync(pulls, JSON.stringify([{ number: 7, title: 'Home page', state: 'OPEN', isDraft: false, url, headRefName: 'feature/page', baseRefName: 'main' },
  { number: 8, title: 'Another page', state: 'OPEN', isDraft: false, url: 'https://github.com/example/web/pull/8', headRefName: 'feature/another', baseRefName: 'main' }]))
const pullChecks = join(userData, 'checks.json')
writeFileSync(pullChecks, JSON.stringify({ 7: [{ name: 'build', bucket: 'pass' }, { name: 'unit tests', bucket: 'pass' }] }))
const land = join(userData, 'land.json')
const head = 'a'.repeat(40)
const github = { pull: { number: 7, state: 'open', merged: false, draft: false, title: 'Home page', mergeable_state: 'clean', node_id: 'PR_7', head: { sha: head, ref: 'feature/page' }, base: { ref: 'main' }, auto_merge: null },
  repo: { allow_merge_commit: true, allow_squash_merge: true, allow_rebase_merge: false, allow_auto_merge: true }, login: 'dana' }
const holds = (pull = {}, more = {}) => writeFileSync(land, JSON.stringify({ ...github, ...more, pull: { ...github.pull, ...pull } }))
holds()
const written = (file) => existsSync(file + '.writes') ? readFileSync(file + '.writes', 'utf8').trim().split('\n').map((x) => JSON.parse(x)) : []
const writes = () => written(land)
const reviews = join(userData, 'review.json')
const standing = (headRefOid = head) => writeFileSync(reviews, JSON.stringify({ answer: { data: { viewer: { login: 'dana' }, repository: { pullRequest: { headRefOid, state: 'OPEN', author: { login: 'alice' }, reviews: { nodes: [] } } } } } }))
standing()
const reviewed = () => written(reviews)

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_page', vendor: 'shell', cwd: repo, title: 'Home page', createdAt: 1, lastActiveAt: 30, worktree: { root: repo, path: repo, branch: 'feature/page' } }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: { mobile: true },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 10_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await fn().catch(() => false)) return true
  return false
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: process.env.OYAKATA_LANGUAGE ?? 'en', OYAKATA_MOBILE_PORT: String(port),
    OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_PULL_REQUEST_CHECKS: pullChecks, OYAKATA_E2E_PULL_REQUEST_LAND: land, OYAKATA_E2E_PULL_REQUEST_REVIEW: reviews },
})
const shot = async (name) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
    w.webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    return (await w.webContents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(png, 'base64'))
}
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  await until(async () => (await fetch(base)).status === 200)
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `${base}/#pair=${code}`)
  const phone = await opened
  await phone.waitForLoadState('domcontentloaded')
  await phone.locator('.phone-session', { hasText: 'Home page' }).click()
  const bar = phone.locator('.phone-changes')
  await bar.waitFor({ timeout: 30_000 })
  await bar.click()
  const list = phone.getByRole('dialog', { name: 'Changes' })
  const pr = list.locator('.phone-checks')
  check('the pull request can be merged from the changes', await until(async () => (await pr.getByRole('button', { name: 'Merge…' }).count()) === 1), await list.innerText())
  await shot('mobile-merge-1-list.png')
  const sheet = phone.getByRole('dialog', { name: 'Merge pull request #7' })
  const text = async () => (await sheet.innerText()).replace(/\s+/g, ' ')
  const says = (words) => until(async () => (await text()).includes(words))
  const buttons = async () => (await sheet.locator('.phone-pull').getByRole('button').allInnerTexts()).join('|')
  const open = async () => {
    await pr.getByRole('button', { name: 'Merge…' }).click()
    await until(async () => !(await text()).includes('Loading…'))
  }
  const close = async () => {
    await phone.evaluate(() => history.back())
    await until(async () => (await sheet.count()) === 0)
  }

  await open()
  check('it says what goes where: the title, both branches and the commit', (await says('Home page feature/page → main')) && (await text()).includes('aaaaaaa'), await text())
  check('how the checks stand, and as whom', (await text()).includes('Checks: 2 passed') && (await text()).includes('on GitHub as @dana using gh. The branch is kept.'), await text())
  check('only the ways its repository allows, a merge commit chosen', (await sheet.getByRole('radio').count()) === 2 && (await sheet.getByRole('radio', { name: 'Create a merge commit' }).isChecked()))
  check('the button is called as what it does', (await buttons()) === 'Create a merge commit|Cancel', await buttons())
  await sheet.getByRole('radio', { name: 'Squash and merge' }).check()
  check('also with another way chosen', (await buttons()) === 'Squash and merge|Cancel', await buttons())
  await shot('mobile-merge-2-ready.png')
  check('nothing is written by looking', writes().length === 0)
  await close()
  check('back leaves the changes open', (await list.count()) === 1)

  // A review of it.
  const review = phone.getByRole('dialog', { name: 'Review' })
  const said = async () => (await review.innerText()).replace(/\s+/g, ' ')
  const tells = (words) => until(async () => (await said()).includes(words))
  const box = review.getByRole('textbox', { name: 'What you think of the whole' })
  const submit = review.getByRole('button', { name: 'Submit review' })
  const openReview = async () => {
    await pr.getByRole('button', { name: 'Review…' }).click()
    await box.waitFor()
  }
  const closeReview = async () => {
    await phone.evaluate(() => history.back())
    await until(async () => (await review.count()) === 0)
  }
  await openReview()
  check('a review says of what it is, and as whom it goes', (await said()).includes('Home page feature/page → main') && (await said()).includes('Checks: 2 passed') && (await said()).includes('posted to GitHub as @dana using gh.') && (await review.getByRole('link', { name: 'See the changes on GitHub' }).getAttribute('href')) === url + '/files', await said())
  check('with no words, neither a comment nor changes asked for can go', (await submit.isDisabled()) && await (async () => {
    await review.getByRole('radio', { name: 'Request changes' }).check()
    return submit.isDisabled()
  })())
  await review.getByRole('radio', { name: 'Approve' }).check()
  check('an approval can', await submit.isEnabled())
  await box.fill('Reads well.')
  await shot('mobile-merge-8-review.png')
  // A short screen, or one the keyboard leaves little of: the fields keep their height, and the rest scrolls.
  const tall = (height) => app.evaluate(({ BrowserWindow }, height) => BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500).setSize(390, height), height)
  await tall(520)
  await phone.waitForFunction(() => innerHeight <= 520)
  const room = await box.evaluate((e) => e.clientHeight)
  check('on a short screen there is still room to write', room >= 70, room)
  await shot('mobile-merge-8-short.png')
  await tall(844)
  await phone.waitForFunction(() => innerHeight > 520)
  await closeReview()
  await openReview()
  check('what was written and chosen is still there when it is opened again', (await box.inputValue()) === 'Reads well.' && (await review.getByRole('radio', { name: 'Approve' }).isChecked()))
  standing('b'.repeat(40))
  await submit.click()
  check('with commits it was not shown it does not go', (await tells('The pull request has new commits.')) && reviewed().length === 0 && (await submit.count()) === 0, await said())
  standing()
  await review.getByRole('button', { name: 'Read how it is now' }).click()
  await submit.waitFor()
  // GitHub has it, but the phone never hears.
  await phone.route('**/api/pull-review', async (route) => {
    await route.fetch()
    await route.abort()
  })
  await submit.dblclick()
  check('with no answer it says that it may have gone', (await tells('it is not known whether the review was sent')) && reviewed().length === 1, await said())
  await phone.unroute('**/api/pull-review')
  // Meanwhile the person sends another from the computer.
  const fromComputer = await page.evaluate(([root, url, head]) => window.oyakata.submitPullRequestReview(root, 7, url, 'dana', { verdict: 'comment', body: 'From the computer.', comments: [], head }), [repo, url, head])
  check('one from the computer goes meanwhile', fromComputer.ok && reviewed().length === 2, JSON.stringify(fromComputer))
  await closeReview()
  await openReview()
  check('and the words stay, also when it is opened again', (await box.inputValue()) === 'Reads well.')
  await submit.click()
  check('sent again it is found on GitHub, not sent twice', (await tells('The review was sent.')) && reviewed().length === 2 && reviewed()[0].event === 'APPROVE' && reviewed()[0].body === 'Reads well.' && reviewed()[0].commit_id === head, JSON.stringify(reviewed()))
  await review.getByRole('button', { name: 'Back to the changes' }).click()
  await openReview()
  check('the next one starts empty', (await box.inputValue()) === '' && (await review.getByRole('radio', { name: 'Comment' }).isChecked()))
  await box.fill('One more thing.')
  await submit.click()
  check('and goes as another', (await tells('The review was sent.')) && reviewed().length === 3 && reviewed()[2].event === 'COMMENT' && reviewed()[2].body === 'One more thing.', JSON.stringify(reviewed().at(-1)))
  await closeReview()
  // Go back while the phone is waiting for a reply, and start writing another review.
  await openReview()
  let pendingReview
  await phone.route('**/api/pull-review', (route) => { pendingReview = route })
  await box.fill('Before going back.')
  await submit.click()
  await until(async () => !!pendingReview)
  const response = await pendingReview.fetch()
  await closeReview()
  await openReview()
  await box.fill('After going back.')
  await pendingReview.fulfill({ response })
  await phone.unroute('**/api/pull-review')
  await closeReview()
  await openReview()
  check('the earlier send left the new review in place', await box.inputValue() === 'After going back.')
  await submit.click()
  check('the phone still checks whether the previous review arrived', (await tells('The review you sent before did arrive.')) && reviewed().length === 4, await said())
  await submit.click()
  check('the new words can then go once', (await tells('The review was sent.')) && reviewed().length === 5 && reviewed()[4].body === 'After going back.', JSON.stringify(reviewed().at(-1)))
  await closeReview()
  holds({ user: { login: 'dana' } })
  await openReview()
  check('on a pull request of one’s own there is only a comment to send', (await said()).includes('This is your own pull request') && (await review.getByRole('radio').count()) === 0, await said())
  await closeReview()
  holds()

  // Not what was shown any more: nothing goes to GitHub.
  await open()
  holds({ head: { sha: 'b'.repeat(40), ref: 'feature/page' } })
  await sheet.getByRole('button', { name: 'Create a merge commit' }).click()
  check('with new commits it is not merged, and says so', (await says('Not merged. The pull request has new commits.')) && writes().length === 0, await text())
  check('and offers to read it, not to merge', (await buttons()) === 'Read how it is now|Cancel', await buttons())
  await shot('mobile-merge-3-new-commits.png')
  await sheet.getByRole('button', { name: 'Read how it is now' }).click()
  check('read again, it shows the new commit', await says('bbbbbbb') && (await buttons()) === 'Create a merge commit|Cancel', await text())
  holds({ head: { sha: 'b'.repeat(40), ref: 'feature/page' }, base: { ref: 'release' } })
  await sheet.getByRole('button', { name: 'Create a merge commit' }).click()
  check('nor is it merged into another branch than the one shown', (await says('goes into another branch now')) && writes().length === 0, await text())
  await close()
  holds()
  await open()
  holds({}, { login: 'eve' })
  await sheet.getByRole('button', { name: 'Create a merge commit' }).click()
  check('nor as another account', (await says('The GitHub account changed.')) && writes().length === 0, await text())
  await close()
  // Held back since, with the same commit: GitHub would let some people merge it all the same.
  holds()
  await open()
  holds({ mergeable_state: 'blocked' })
  await sheet.getByRole('button', { name: 'Create a merge commit' }).click()
  check('nor when GitHub holds it back since', (await says('Not merged. GitHub does not let it merge now.')) && writes().length === 0, await text())
  await sheet.getByRole('button', { name: 'Read how it is now' }).click()
  check('read again, it says what is missing', (await says('required reviews or checks are missing')) && (await buttons()) === 'Enable auto-merge|Cancel', await buttons())
  await close()
  holds()
  await open()
  holds({ mergeable_state: 'unstable' })
  await sheet.getByRole('button', { name: 'Create a merge commit' }).click()
  check('nor when a check has not passed since', (await says('Not merged. A check has not passed since.')) && writes().length === 0, await text())
  await sheet.getByRole('button', { name: 'Read how it is now' }).click()
  check('told of it, it can still be merged', (await says('It can still be merged.')) && (await buttons()) === 'Create a merge commit|Cancel', await buttons())
  await close()

  // Held back: auto-merge.
  holds({ mergeable_state: 'blocked' }, { repo: { ...github.repo, allow_squash_merge: false } })
  await open()
  check('while GitHub holds it back, it can be merged by itself later, and later commits with it', (await says('required reviews or checks are missing')) && (await text()).includes('How: Create a merge commit (the only way this repository allows)') && (await text()).includes('Commits pushed after this are merged with it.') && (await buttons()) === 'Enable auto-merge|Cancel', await text())
  await shot('mobile-merge-4-blocked.png')
  await phone.route('**/api/pull', async (route) => {
    // What GitHub holds once it is turned on.
    const answer = await route.fetch()
    holds({ mergeable_state: 'blocked', auto_merge: { merge_method: 'merge', enabled_by: { login: 'dana' } } })
    await route.fulfill({ response: answer })
  })
  await sheet.getByRole('button', { name: 'Enable auto-merge' }).click()
  check('turned on, it says so and by whom', (await says('Auto-merge is on: GitHub will merge it (Create a merge commit)')) && (await text()).includes('Turned on by @dana.') && (await buttons()) === 'Turn off auto-merge', await text())
  await phone.unroute('**/api/pull')
  check('asked of GitHub once, for the commit shown', writes().length === 1 && writes()[0].method === 'merge' && writes()[0].head === head && !!writes()[0].autoMerge, JSON.stringify(writes()))
  await shot('mobile-merge-5-auto.png')
  // New commits are a reason to turn it off, not in the way of it.
  holds({ mergeable_state: 'blocked', head: { sha: 'c'.repeat(40), ref: 'feature/page' }, auto_merge: { merge_method: 'merge', enabled_by: { login: 'dana' } } })
  await sheet.getByRole('button', { name: 'Turn off auto-merge' }).click()
  check('it can be turned off though commits came since', (await until(async () => writes().length === 2)) && writes()[1].method === null, JSON.stringify(writes()))
  await close()

  holds({ draft: true, mergeable_state: 'draft' })
  await open()
  check('a draft says why it cannot be merged, with no button to', (await says('It is a draft')) && (await buttons()) === 'Cancel' && (await sheet.getByRole('link', { name: 'Open on GitHub' }).getAttribute('href')) === url, await text())
  await close()

  // Asked for straight, as a page gone wrong might: a pull request this session has not.
  const token = await phone.evaluate(() => localStorage.getItem('oyakata-phone-token'))
  const post = async (o) => fetch(`${base}/api/pull`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_page', act: 'merge', number: 7, head, base: 'main', login: 'dana', method: 'merge', ...o }) })
  holds()
  const other = await (await post({ number: 8 })).json()
  check('another pull request, an unknown way or no account is not merged', !other.ok && (await post({ method: 'force' })).status === 400 && (await post({ login: '' })).status === 400 && writes().length === 2, JSON.stringify(other))

  // The computer merges it, but the phone never hears.
  await open()
  await phone.route('**/api/pull', async (route) => {
    await route.fetch()
    await route.abort()
  })
  await sheet.getByRole('button', { name: 'Create a merge commit' }).dblclick()
  check('with no answer it says that it is not known', await says('It is not known whether it was merged.'), await text())
  check('and there is no button to merge, only to look', (await buttons()) === 'Check how it stands' && (await sheet.getByRole('link', { name: 'Open on GitHub' }).count()) === 1, await buttons())
  await phone.waitForTimeout(500)
  check('pressed twice, it was asked of GitHub once', writes().length === 3 && !!writes()[2].merge && writes()[2].head === head, JSON.stringify(writes()))
  await shot('mobile-merge-6-unknown.png')
  await phone.unroute('**/api/pull')
  holds({ state: 'closed', merged: true, mergeable_state: 'unknown' })
  await sheet.getByRole('button', { name: 'Check how it stands' }).click()
  check('looked at, it is merged', (await says('Merged into main. The branch is kept.')) && (await buttons()) === 'Back to the changes', await text())
  await shot('mobile-merge-7-merged.png')
  await sheet.getByRole('button', { name: 'Back to the changes' }).click()
  check('in the changes it is merged too, with nothing left to press', await until(async () => (await pr.innerText()).includes('Merged') && (await pr.getByRole('button', { name: 'Merge…' }).count()) === 0), await list.innerText())
  writeFileSync(join(repo, 'page.html'), '<h1>Home</h1>\n')
  git('add', 'page.html')
  git('commit', '-q', '-m', 'Write the page')
  await list.getByRole('button', { name: 'Refresh' }).click()
  await until(async () => (await list.locator('.phone-file').count()) === 1)
  await phone.evaluate(() => history.back())
  await until(async () => (await list.count()) === 0)
  check('and so says the line over the chat, which leads there still', (await bar.innerText()).replace(/\s+/g, ' ').trim() === 'Pull request #7 Merged ›', await bar.innerText())
  await shot('mobile-merge-9-line.png')
  await bar.click()
  await list.waitFor()

  // The folder is on another branch now, and nothing goes wrong. It has no checks.
  git('switch', '-q', '-c', 'feature/another')
  holds({ number: 8, title: 'Another page', head: { sha: head, ref: 'feature/another' } })
  await until(async () => {
    if (!(await pr.innerText()).includes('Another page')) await list.getByRole('button', { name: 'Refresh' }).click()
    return (await pr.innerText()).includes('Another page')
  }, 30_000)
  await pr.getByRole('button', { name: 'Merge…' }).click()
  const second = phone.getByRole('dialog', { name: 'Merge pull request #8' })
  await second.getByRole('radio', { name: 'Squash and merge' }).check()
  check('one without checks says nothing of them', !(await second.innerText()).includes('Checks'), await second.innerText())
  await second.getByRole('button', { name: 'Squash and merge' }).click()
  check('merged, it says so at once', await until(async () => (await second.innerText()).includes('Merged into main.')), await second.innerText())
  check('the way it was chosen to be', writes().length === 4 && writes()[3].merge === 'repos/example/web/pulls/8' && writes()[3].method === 'squash', JSON.stringify(writes().at(-1)))
} catch (err) {
  failed++
  console.log('FAIL', err)
} finally {
  await app.close().catch(() => {})
}
process.exit(failed ? 1 : 0)
