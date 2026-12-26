// End-to-end check of a session's changes on the phone's page: a line above its chat says how many
// files changed, and opens the list of them; a file opens its diff, wrapped to the phone, and only
// that file is sent. A long diff says how much of it is missing. What the computer's Changes panel
// does not read (an ignored file, one outside the folder) the phone does not get either. The chat
// stays as it was under them. Under the pull request's words the person can add a comment or answer
// one on a line (which says when it is resolved): it goes once, as the account shown, and is kept on the phone until it is there.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/mobile-changes.e2e.mjs
//
// Runs hidden like mobile.e2e.mjs: the phone is a window of the phone's size with no bridge to the
// app, which opens the page over HTTP. The repository is made for the test.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const RECENT = Date.now() - 3_600_000
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
mkdirSync(shotsDir, { recursive: true })
const port = 20000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`

// A repository on a branch of its own: one file committed there; one changed, one new and one very
// long one not committed yet; and one git ignores.
const git = (...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, encoding: 'utf8', windowsHide: true }).trim()
const repo = join(userData, 'web')
mkdirSync(join(repo, 'src', 'pages'), { recursive: true })
git('init', '-q', '-b', 'main')
writeFileSync(join(repo, 'README.md'), '# web\n\nOne line.\n')
writeFileSync(join(repo, '.gitignore'), '.env\n')
git('add', 'README.md', '.gitignore')
git('commit', '-q', '-m', 'first')
git('switch', '-q', '-c', 'feature/page')
writeFileSync(join(repo, 'src', 'pages', 'home.ts'), 'export const a = 1\nexport const b = 2\n')
git('add', 'src/pages/home.ts')
git('commit', '-q', '-m', 'home page')
writeFileSync(join(repo, 'README.md'), `# web\n\nOne line, ${'changed'.repeat(120)}.\n`)
writeFileSync(join(repo, 'notes.md'), 'first note\n')
writeFileSync(join(repo, 'long.txt'), 'a line\n'.repeat(1000))
writeFileSync(join(repo, '.env'), 'SECRET=1\n')
const plain = join(userData, 'plain')
// Its branch has an open pull request, as a stand-in list says, with one check of each kind.
const pulls = join(userData, 'pulls.json')
writeFileSync(pulls, JSON.stringify([{ number: 7, title: 'Home page', state: 'OPEN', isDraft: false, url: 'https://github.com/example/web/pull/7', headRefName: 'feature/page', baseRefName: 'main' },
  { number: 8, title: 'Another page', state: 'MERGED', isDraft: false, url: 'https://github.com/example/web/pull/8', headRefName: 'feature/another', baseRefName: 'main' },
  { number: 9, title: 'Nothing changed', state: 'OPEN', isDraft: true, url: 'https://github.com/example/web/pull/9', headRefName: 'feature/still', baseRefName: 'main' }]))
const pullChecks = join(userData, 'checks.json')
writeFileSync(pullChecks, JSON.stringify({ 7: [
  { name: 'build', bucket: 'pass' },
  { name: 'screen checks', bucket: 'fail', link: 'https://github.com/example/web/actions/runs/1/job/2' },
  { name: 'unit tests', bucket: 'pending' },
], 8: [{ name: 'build', bucket: 'pass' }] }))
// What it says on its page: a description, a comment and a review, one of them with HTML that must stay text, and a picture that must not be fetched.
const pullView = join(userData, 'pr-view.json')
writeFileSync(pullView, JSON.stringify({ 7: {
  description: 'Adds the home page.\nSee <b>notes</b> [link](https://example.com).',
  comments: [{ author: { login: 'alice' }, body: 'Please **add** a test <img src=x onerror=alert(1)>\n![the page](https://example.com/shot.png)\n\n- [our notes](docs/notes.md)\n- [github.com](https://example.com/elsewhere)\n\nSuch as this, with `b` in it:\n\n```ts\ntest("b", () => equal(b, 2))\n```', createdAt: '2026-12-23T01:00:00Z' }],
  reviews: [{ author: { login: 'bob' }, body: 'Looks fine', submittedAt: '2026-12-23T02:00:00Z', state: 'CHANGES_REQUESTED' }],
}, 8: { description: 'Adds another page.', comments: [], reviews: [] }, 9: { description: '', comments: [{ author: { login: 'alice' }, body: 'Is this one still needed?', createdAt: '2026-12-23T01:00:00Z' }], reviews: [] } }))
// The comments on its lines, a thread of two, and the account signed in; writes are kept beside it.
const lineComments = join(userData, 'review-comments.json')
const lineComment = { id: 81, path: 'src/pages/home.ts', line: 2, body: 'Is b used?', created_at: new Date(Date.now() - 2 * 3_600_000).toISOString(), diff_hunk: '@@ -0,0 +1,2 @@\n+export const a = 1\n+export const b = 2', user: { login: 'bob' }, pull_request_url: 'https://api.github.com/repos/example/web/pulls/7' }
writeFileSync(lineComments, JSON.stringify({ login: 'dana', comments: [{ ...lineComment, id: 82, in_reply_to_id: 81, body: 'I wonder too.', user: { login: 'alice' } }, lineComment] }))
const nextWrite = (o) => writeFileSync(lineComments, JSON.stringify({ ...JSON.parse(readFileSync(lineComments, 'utf8')), ...o }))
const writes = () => existsSync(lineComments + '.writes') ? readFileSync(lineComments + '.writes', 'utf8').trim().split('\n').map((x) => JSON.parse(x)) : []
mkdirSync(plain)
// A folder with nothing changed, on a branch whose pull request has no checks.
const still = join(userData, 'still')
mkdirSync(still)
const inStill = (...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: still, windowsHide: true, stdio: 'ignore' })
inStill('init', '-q', '-b', 'main')
inStill('commit', '-q', '--allow-empty', '-m', 'first')
inStill('switch', '-q', '-c', 'feature/still')

// A conversation long enough to scroll, as Claude Code keeps it; its CLI is not started here.
const claudeHome = join(userData, 'claude-home')
const conversation = 'b1b2b3b4-c5c6-4d7d-8e8e-f9f9f9f9f9f9'
mkdirSync(join(claudeHome, 'projects', 'e2e-project'), { recursive: true })
writeFileSync(
  join(claudeHome, 'projects', 'e2e-project', `${conversation}.jsonl`),
  Array.from({ length: 40 }, (_, i) => `${JSON.stringify({ uuid: `x${i}`, timestamp: new Date(RECENT + i).toISOString(), type: 'assistant', message: { content: [{ type: 'text', text: `Answer number ${i}` }] } })}\n`).join(''),
)
const agent = join(userData, 'stand-in-claude.mjs')
writeFileSync(agent, `console.log(process.argv[2] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')\n`)

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_page', vendor: 'claude', cwd: repo, title: 'Home page', createdAt: 1, lastActiveAt: RECENT + 30, vendorSessionId: conversation, worktree: { root: repo, path: repo, branch: 'feature/page' } },
      { id: 's_plain', vendor: 'shell', cwd: plain, title: 'No repository', createdAt: 2, lastActiveAt: RECENT + 20 },
      { id: 's_still', vendor: 'shell', cwd: still, title: 'Still', createdAt: 3, lastActiveAt: RECENT + 10, worktree: { root: still, path: still, branch: 'feature/still' } },
      // On other machines: never started here, so none is reached.
      { id: 's_ssh', vendor: 'shell', cwd: 'ssh://dev-box/home/me/api', title: 'Over there', createdAt: 4, lastActiveAt: RECENT + 5 },
      { id: 's_wsl', vendor: 'shell', cwd: 'wsl://Ubuntu/home/me/web', title: 'In WSL', createdAt: 5, lastActiveAt: RECENT + 4 },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: { mobile: true, commands: { claude: `node '${agent}'` } },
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
  env: {
    ...process.env,
    OYAKATA_USER_DATA: userData,
    OYAKATA_HIDDEN: '1',
    OYAKATA_LANGUAGE: 'en',
    OYAKATA_MOBILE_PORT: String(port),
    CLAUDE_CONFIG_DIR: claudeHome,
    OYAKATA_E2E_PULL_REQUESTS: pulls,
    OYAKATA_E2E_PULL_REQUEST_CHECKS: pullChecks,
    OYAKATA_E2E_PULL_REQUEST_VIEW: pullView,
    OYAKATA_E2E_REVIEW_COMMENTS: lineComments,
  },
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
  const asked = []
  const elsewhere = []
  phone.on('request', (r) => {
    const url = new URL(r.url())
    if (/^https?:$/.test(url.protocol) && url.origin !== base) elsewhere.push(r.url())
    if (url.pathname === '/api/changes') asked.push(url.searchParams.get('path') ?? '(list)')
  })
  await phone.waitForLoadState('domcontentloaded')
  await phone.locator('.phone-session', { hasText: 'Home page' }).click()
  const chat = phone.locator('.phone-chat .chat')
  await until(async () => (await chat.innerText()).includes('Answer number 39'), 20_000)

  // A press lands within 44px each way: a button's own box, or the unseen box a rule widens it by (mobile.css).
  const tooSmall = () => phone.evaluate(() => [...document.querySelectorAll('button')].filter((b) => {
    const r = b.getBoundingClientRect()
    if (!r.width || !r.height || b.closest('[inert]') || getComputedStyle(b).visibility === 'hidden') return false
    const after = getComputedStyle(b, '::after')
    const w = Math.max(r.width, after.content === 'none' ? 0 : parseFloat(after.width) || 0)
    const h = Math.max(r.height, after.content === 'none' ? 0 : parseFloat(after.height) || 0)
    return w < 43.5 || h < 43.5
  }).map((b) => `${b.className || b.tagName} "${(b.getAttribute('aria-label') || b.innerText).slice(0, 20)}"`))
  const bar = phone.locator('.phone-changes')
  check('above the chat, how many files changed, with the lines added and removed', await until(async () => /^4 changed files\s+\+1004 −1/.test((await bar.innerText()).replace(/\s+/g, ' '))), await bar.innerText().catch(() => 'none'))
  await shot('mobile-changes-1-chat.png')
  check('the buttons of the chat take a finger: a press lands within 44px', (await tooSmall()).length === 0, (await tooSmall()).join(', '))
  // The changes and the files share a line where their words fit, and stand one below the other where they do not.
  const lines = () => phone.evaluate(() => {
    const [c, f] = ['.phone-changes', '.phone-files-line'].map((x) => document.querySelector(x).getBoundingClientRect())
    const cut = [...document.querySelectorAll('.phone-lines > button')].some((b) => b.scrollWidth > b.clientWidth + 1)
    return { same: c.top === f.top, below: f.top >= c.bottom - 1, wide: Math.round(f.width) >= innerWidth, filled: Math.round(f.right) === innerWidth, cut, across: document.documentElement.scrollWidth > innerWidth }
  })
  const short = await lines()
  check('the changes and the files share one line', short.same && short.filled && !short.cut && !short.across, JSON.stringify(short))
  const large = await phone.addStyleTag({ content: '.phone-lines > button, .phone-lines .phone-counts { font-size: 26px !important; }' })
  const big = await lines()
  check('with large text they stand one below the other, each the whole width', big.below && big.wide && big.filled && !big.cut && !big.across, JSON.stringify(big))
  await shot('mobile-changes-1-large-text.png')
  await large.evaluate((e) => e.remove())
  // The line stays one line when the phone loses its connection and gets it back.
  const link = await phone.context().newCDPSession(phone)
  await link.send('Network.enable')
  await link.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  await phone.waitForTimeout(3000)
  await link.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  await phone.waitForTimeout(4000)
  check('and is still one line after the phone was offline and came back', (await bar.count()) === 1, String(await bar.count()))
  // Where the conversation is read, to be found again after.
  await chat.evaluate((el) => {
    el.dataset.same = 'yes'
    for (const x of el.querySelectorAll('*')) if (x.scrollHeight > x.clientHeight + 100 && getComputedStyle(x).overflowY !== 'visible') x.scrollTop = 120
  })
  await phone.waitForTimeout(300)
  const places = () => chat.evaluate((el) => [...el.querySelectorAll('*')].filter((x) => x.scrollTop > 0).map((x) => Math.round(x.scrollTop)).join())
  const place = await places()

  await bar.click()
  const list = phone.getByRole('dialog', { name: 'Changes' })
  const rows = async () => (await list.locator('.phone-file').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ').trim())
  check('it opens the files: not committed yet, then committed on the branch', await until(async () => (await rows()).length === 4), (await rows()).join(' | '))
  check('each with its lines added and removed', (await rows()).includes('README.md +1 −1') && (await rows()).includes('home.ts src/pages/ New +2 −0') && (await rows()).includes('long.txt New +1000 −0'), (await rows()).join(' | '))
  check('in two groups, saying what the branch is compared with', (await list.locator('section:not(.phone-checks) .phone-heading').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ')).join(' | ') === 'Not committed 3 | Committed on this branch (since main) 1', (await list.locator('section:not(.phone-checks) .phone-heading').allInnerTexts()).join(' | '))
  check('a file git ignores is not listed', !(await list.innerText()).includes('.env'))
  // What the computer has read of the pull request; asked again until it has.
  const pr = list.getByRole('region', { name: 'Checks of pull request #7' })
  check('over the files, the pull request’s checks as the computer read them', await until(async () => {
    if ((await pr.count()) === 0) await list.getByRole('button', { name: 'Refresh' }).click()
    return (await pr.innerText()).includes('1 failed, 1 running, 1 passed')
  }, 30_000), (await list.innerText()).replace(/\s+/g, ' ').slice(0, 300))
  check('at the top, its title and that it is open', (await pr.innerText()).replace(/\s+/g, ' ').startsWith('Home page Open for review Checks of pull request #7'), (await pr.innerText()).slice(0, 100))
  // The person is out, and the window on the computer hidden: it reads nothing of GitHub meanwhile.
  const pageHidden = (hidden) => page.evaluate((hidden) => {
    if (hidden) Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    else delete document.hidden
  }, hidden)
  const had = readFileSync(pullChecks, 'utf8')
  await pageHidden(true)
  await phone.waitForTimeout(20_500)
  writeFileSync(pullChecks, JSON.stringify({ ...JSON.parse(had), 7: [{ name: 'screen checks', bucket: 'pass', state: 'SUCCESS' }] }))
  await list.getByRole('button', { name: 'Refresh' }).click()
  check('with the window hidden, Refresh reads them of GitHub again', await until(async () => (await pr.innerText()).includes('1 passed') && !(await pr.innerText()).includes('failed'), 6000), (await pr.innerText()).slice(0, 300))
  writeFileSync(pullChecks, had)
  await phone.waitForTimeout(20_500)
  await list.getByRole('button', { name: 'Back' }).click()
  await bar.click()
  check('and so does opening the changes', await until(async () => (await pr.innerText()).includes('1 failed, 1 running, 1 passed'), 6000), (await pr.innerText()).slice(0, 300))
  await pageHidden(false)
  check('those not passed are named, the failed one a link to its page', (await pr.locator('li').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim()).join(' | ') === '✕ screen checks | ● unit tests' && (await pr.getByRole('link', { name: 'screen checks' }).getAttribute('href')) === 'https://github.com/example/web/actions/runs/1/job/2')
  check('it can be reviewed and merged from there (see mobile-merge.e2e.mjs), and its words read', (await pr.getByRole('button').allInnerTexts()).join('|') === 'Review…|Merge…|Read the description, comments and reviews')
  // Read when asked, the newest first.
  await pr.getByRole('button', { name: 'Read the description, comments and reviews' }).click()
  check('its description is read: HTML in it stays text, and a link says where it leads', await until(async () => (await pr.innerText()).includes('Adds the home page.\nSee <b>notes</b> link (example.com).')), (await pr.innerText()).slice(0, 300))
  check('with the review first, then the comment', await until(async () => {
    const text = (await pr.innerText()).replace(/\s+/g, ' ')
    return text.indexOf('bob · Changes requested') >= 0 && text.indexOf('bob') < text.indexOf('alice') && text.includes('Please add a test <img src=x onerror=alert(1)> Image: the page (example.com/shot.png) our notes github.com (example.com/elsewhere)')
  }), (await pr.innerText()).slice(0, 400))
  const links = await pr.locator('.phone-pr-words a').evaluateAll((all) => all.map((a) => [a.getAttribute('href'), a.target, a.rel].join(' ')).join(' | '))
  check('a picture is a link to it, and only an address on the web is a link', links === 'https://example.com _blank noreferrer | https://example.com/shot.png _blank noreferrer | https://example.com/elsewhere _blank noreferrer' && (await pr.locator('.phone-pr-words img, .phone-pr-words p b').count()) === 0, links)
  check('and nothing was fetched from elsewhere to show them', elsewhere.length === 0, elsewhere.join())
  check('its Markdown is drawn', (await pr.locator('.phone-pr-words strong').innerText()) === 'add' && (await pr.locator('.phone-pr-body li').count()) === 2 && (await pr.locator('.phone-pr-body pre code').innerText()).trim() === 'test("b", () => equal(b, 2))')
  const thread = pr.locator('li', { hasText: 'Is b used?' })
  check('the comments on lines are under them by thread, each with its lines and from its start', (await thread.innerText()).replace(/\s+/g, ' ').replace(/ · 2 h ago/g, ' (then)').startsWith('src/pages/home.ts:2 +export const a = 1 +export const b = 2 bob (then) Is b used? alice (then) I wonder too.'), await thread.innerText().catch(() => 'none'))
  check('a comment or a reply can be written', (await pr.getByRole('button').allInnerTexts()).join('|') === 'Review…|Merge…|Reply…|Add a comment')
  await pr.getByRole('button', { name: 'Add a comment' }).click()
  const box = pr.getByRole('textbox', { name: 'Comment' })
  const sendIt = pr.getByRole('button', { name: 'Send comment' })
  check('it says who it is posted as before it is sent, and nothing empty goes', (await pr.innerText()).includes('This will be posted to GitHub as @dana using gh.') && (await sendIt.isDisabled()))
  await box.fill('Thanks!\nI added one.')
  await box.scrollIntoViewIfNeeded()
  await shot('mobile-changes-5-comment.png')
  check('its buttons take a finger too', (await tooSmall()).length === 0, (await tooSmall()).join(', '))
  // The computer posts it, but the phone never hears: the words stay, and sent again they are found, not posted twice.
  await phone.route('**/api/pr-comment', async (route) => {
    await route.fetch()
    await route.abort()
  })
  await sendIt.click()
  check('with no answer it says it may have gone', await until(async () => (await pr.innerText()).includes('it is not known whether the comment was sent')), (await pr.innerText()).slice(0, 300))
  await phone.unroute('**/api/pr-comment')
  check('and keeps the words', (await box.inputValue()) === 'Thanks!\nI added one.' && writes().length === 1)
  check('also when the screen is left and opened again', await (async () => {
    await list.getByRole('button', { name: 'Back' }).click()
    await until(async () => (await list.count()) === 0)
    await bar.click()
    await pr.getByRole('button', { name: 'Read the description, comments and reviews' }).click()
    return until(async () => (await box.inputValue()) === 'Thanks!\nI added one.')
  })())
  // Changed and changed back, with the list read anew since, they are still the words that may have gone.
  await box.fill('Thanks!')
  await box.fill('Thanks!\nI added one.')
  await sendIt.click()
  check('sent again it is found on GitHub and not posted a second time', await until(async () => (await pr.innerText()).includes('Comment sent.')) && writes().length === 1 && writes()[0].kind === 'comment' && writes()[0].login === 'dana', JSON.stringify(writes()))
  check('and is among the comments once, the newest', await until(async () => (await pr.locator('li', { hasText: 'I added one.' }).count()) === 1) && (await pr.locator('li').allInnerTexts()).findIndex((x) => x.includes('I added one.')) === 2, (await pr.locator('li').allInnerTexts()).join(' | '))
  // The same words said on purpose once more are another comment.
  await pr.getByRole('button', { name: 'Add a comment' }).click()
  await box.fill('Thanks!\nI added one.')
  await sendIt.dblclick()
  check('the same words written anew are posted', await until(async () => writes().length === 2))
  await until(async () => (await pr.innerText()).includes('Comment sent.'))
  await phone.waitForTimeout(500)
  check('once, though the button was pressed twice', writes().length === 2)
  // A reply whose answer from GitHub is lost: looked for by the computer, in both cases.
  await thread.getByRole('button', { name: 'Reply…' }).click()
  const reply = thread.getByRole('textbox', { name: 'Reply' })
  await reply.fill('Yes, on the next page.')
  nextWrite({ lose: 'before' })
  await thread.getByRole('button', { name: 'Send reply' }).click()
  check('a reply GitHub did not get says so, and stays', await until(async () => (await thread.innerText()).includes('GitHub did not answer, and the comment is not there. Try again.')) && (await reply.inputValue()) === 'Yes, on the next page.', await thread.innerText())
  nextWrite({ lose: 'after' })
  await thread.getByRole('button', { name: 'Send reply' }).click()
  check('one it did get counts as sent, under its thread', await until(async () => (await thread.innerText()).includes('Reply sent.') && (await thread.innerText()).includes('Yes, on the next page.')) && writes().at(-1).kind === 'reply' && writes().at(-1).id === 81, await thread.innerText())
  await shot('mobile-changes-6-replied.png')
  nextWrite({ login: 'someone-else' })
  await thread.getByRole('button', { name: 'Reply…' }).click()
  await reply.fill('One more thing.')
  const count = writes().length
  await thread.getByRole('button', { name: 'Send reply' }).click()
  check('signed in as someone else meanwhile, nothing is posted', await until(async () => (await thread.innerText()).includes('The GitHub account changed.')) && writes().length === count)
  await reply.fill('')
  nextWrite({ login: 'dana' })

  // Where it goes: only to the pull request that was on the screen.
  check('all so far went to the pull request shown', writes().every((w) => w.url === 'https://github.com/example/web/pull/7'), writes().map((w) => w.url).join())
  await pr.getByRole('button', { name: 'Add a comment' }).click()
  await box.fill('Only for number seven.')
  git('switch', '-q', '-c', 'feature/another')
  await sendIt.click()
  check('the folder being on another pull request meanwhile, nothing is posted', await until(async () => (await pr.innerText()).includes('is not the one shown any more')) && writes().length === count && (await box.inputValue()) === 'Only for number seven.', (await pr.innerText()).slice(0, 300))
  const other = list.getByRole('region', { name: 'pull request #8' })
  await until(async () => {
    if ((await other.count()) === 0) await list.getByRole('button', { name: 'Refresh' }).click()
    return (await other.count()) === 1
  }, 30_000)
  check('at the top, its title and how it stands: the other one, merged', (await other.innerText()).replace(/\s+/g, ' ').startsWith('Another page Merged Pull request #8'), (await other.innerText()).slice(0, 100))
  await other.getByRole('button', { name: 'Read the description, comments and reviews' }).click()
  const addOther = other.getByRole('button', { name: 'Add a comment' })
  check('words left for one pull request are not in the box of another', await until(async () => (await addOther.count()) === 1) && (await other.getByRole('textbox').count()) === 0, (await list.innerText()).slice(0, 300))
  await addOther.click()
  await other.getByRole('textbox', { name: 'Comment' }).fill('For number eight.')
  await other.getByRole('button', { name: 'Cancel' }).click()
  check('put away, the button says there are words to go on with', (await other.getByRole('button', { name: 'Continue writing…' }).count()) === 1)
  await other.getByRole('button', { name: 'Continue writing…' }).click()
  await other.getByRole('button', { name: 'Send comment' }).click()
  check('one written on that goes there', await until(async () => writes().length === count + 1) && writes().at(-1).url === 'https://github.com/example/web/pull/8' && writes().at(-1).body === 'For number eight.', JSON.stringify(writes().at(-1)))
  await until(async () => (await other.innerText()).includes('Comment sent.'))
  // Asked straight from the computer, as a page gone wrong might: another pull request's number, or a comment of another.
  const phoneToken = await phone.evaluate(() => localStorage.getItem('oyakata-phone-token'))
  const post = async (o) => (await fetch(`${base}/api/pr-comment`, { method: 'POST', headers: { authorization: `Bearer ${phoneToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_page', number: 7, login: 'dana', body: 'Straight.', above: 0, ...o }) })).json()
  const wrong = await post({})
  git('switch', '-q', 'feature/page')
  nextWrite({ comments: [...JSON.parse(readFileSync(lineComments, 'utf8')).comments, { ...lineComment, id: 91, pull_request_url: 'https://api.github.com/repos/example/web/pulls/9' }] })
  const astray = await post({ replyTo: 91 })
  check('nor does another pull request’s number, or a reply to a comment of another, post anything', !wrong.ok && !astray.ok && writes().length === count + 1, JSON.stringify([wrong, astray, writes().length]))
  const twice = await Promise.all([post({}), post({})])
  check('sent twice at the same moment it is posted once', twice.some((r) => r.ok) && writes().length === count + 2 && writes().at(-1).url.endsWith('/pull/7'), JSON.stringify([twice, writes().length]))
  await until(async () => {
    if ((await pr.count()) === 0) await list.getByRole('button', { name: 'Refresh' }).click()
    return (await pr.count()) === 1
  }, 30_000)
  await pr.getByRole('button', { name: 'Read the description, comments and reviews' }).click()
  await until(async () => (await box.inputValue()) === 'Only for number seven.')
  // Somebody answers meanwhile: Refresh reads what was said again, and leaves what is being written.
  check('not everything being there is not said while it is', !(await pr.innerText()).includes('Not everything is shown here.'))
  check('nor is a thread said to be resolved that is not', !/resolved/i.test(await pr.innerText()))
  nextWrite({ resolved: [81] })
  const view = JSON.parse(readFileSync(pullView, 'utf8'))
  view[7].comments.push({ author: { login: 'alice' }, body: `Later words. ${'I went through the other pages as well, and they look right to me. '.repeat(30)}`, createdAt: '2026-12-23T00:30:00Z' })
  writeFileSync(pullView, JSON.stringify(view))
  await list.getByRole('button', { name: 'Refresh' }).click()
  check('refreshed, what was said meanwhile is there, and the words being written stay', await until(async () => (await pr.innerText()).includes('Later words.')) && (await box.inputValue()) === 'Only for number seven.')
  check('a thread resolved meanwhile says so', await until(async () => (await thread.innerText()).replace(/\s+/g, ' ').startsWith('src/pages/home.ts:2 Resolved ')), (await thread.innerText()).slice(0, 80))
  await phone.locator('.phone-files').evaluate((el) => { el.scrollTop = 0 })
  const foot = await box.evaluate((el) => ({ top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom, screen: window.innerHeight, more: el.closest('.phone-files').scrollHeight, edge: !!document.elementFromPoint(40, window.innerHeight - 3)?.closest('.phone-pr-add') }))
  check('the box to add a comment is at the foot of the screen, with more to read below', foot.top > foot.screen / 2 && foot.bottom < foot.screen && foot.more > foot.screen * 1.5 && foot.edge, JSON.stringify(foot))
  await thread.getByRole('button', { name: 'Reply…' }).click()
  await reply.evaluate((el) => el.scrollIntoView({ block: 'end' }))
  check('it is never over a reply being written', await reply.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return [r.top + 5, r.bottom - 5].every((y) => document.elementFromPoint(r.left + 40, y) === el)
  }))
  await thread.getByRole('button', { name: 'Cancel' }).click()
  nextWrite({ resolved: 'fail' })
  await list.getByRole('button', { name: 'Refresh' }).click()
  check('when that cannot be read it is said, and the comments are there', await until(async () => (await pr.innerText()).includes('Which of these are resolved could not be read from GitHub.')) && (await thread.count()) === 1)
  nextWrite({ resolved: [81] })
  check('a comment cut short says where the rest is', (await pr.getByRole('link', { name: 'Not everything is shown here. See the rest on GitHub.' }).getAttribute('href')) === 'https://github.com/example/web/pull/7')
  // Switched to another branch, or to none, the folder is not the pull request's any more.
  const refreshed = async (gone) => until(async () => {
    await list.getByRole('button', { name: 'Refresh' }).click()
    return ((await pr.count()) === 0) === gone
  })
  git('switch', '-q', '-c', 'feature/other')
  check('on another branch its checks are not shown', await refreshed(true))
  git('switch', '-q', 'feature/page')
  check('back on it they are', await refreshed(false))
  git('switch', '-q', '--detach')
  check('nor with no branch checked out', await refreshed(true))
  git('switch', '-q', 'feature/page')
  await refreshed(false)
  check('no file’s diff is asked for yet', asked.every((a) => a === '(list)'), asked.join())
  await shot('mobile-changes-2-files.png')
  check('and those of the changes list', (await tooSmall()).length === 0, (await tooSmall()).join(', '))

  await list.locator('.phone-file', { hasText: 'README.md' }).click()
  const readme = phone.getByRole('dialog', { name: 'README.md' })
  check('a file opens its diff, with the lines before and after', await until(async () => (await readme.locator('.diff-line.del').allInnerTexts()).join().includes('One line.') && (await readme.locator('.diff-line.add').allInnerTexts()).join().includes('One line, changed')))
  check('only that file is asked for', asked.filter((a) => a !== '(list)').every((a) => a === 'README.md'), asked.join())
  const fits = await readme.locator('.diff').evaluate((el) => ({ across: el.scrollWidth <= el.clientWidth + 1, page: document.documentElement.scrollWidth <= window.innerWidth, tall: el.getBoundingClientRect().bottom > window.innerHeight * 0.9 }))
  check('a long line is wrapped to the phone, and the diff takes the rest of the screen', fits.across && fits.page && fits.tall, JSON.stringify(fits))
  check('one line number a line', (await readme.locator('.diff-line.ctx').first().locator('.diff-no:visible').count()) === 1 && (await readme.locator('.diff-line.del').first().locator('.diff-no:visible').innerText()) === '3')
  check('nothing to stage or discard, and the only commit is of all changes at once', (await readme.getByRole('button').allInnerTexts()).concat(await list.getByRole('button').allInnerTexts()).every((b) => !/stage|discard/i.test(b) && (!/commit/i.test(b) || b.trim() === 'Commit all changes')))
  await shot('mobile-changes-3-diff.png')
  // The computer's Diff colors, chosen while the phone is open: the lines and the counts follow.
  const colors = () => readme.evaluate((el) => {
    const of = (selector, what) => getComputedStyle(el.querySelector(selector))[what]
    return { counts: `${of('.phone-counts .add', 'color')} / ${of('.phone-counts .del', 'color')}`, lines: `${of('.diff-line.add', 'backgroundColor')} / ${of('.diff-line.del', 'backgroundColor')}` }
  })
  const usual = await colors()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('.modal.settings').locator('.settings-nav').getByRole('button', { name: 'Appearance', exact: true }).click()
  const choice = page.locator('.modal.settings').getByLabel('Diff colors')
  await choice.selectOption('blue-orange')
  check('blue and orange chosen on the computer reach the open phone', await until(async () => (await colors()).counts === 'rgb(29, 78, 216) / rgb(166, 75, 6)') && (await colors()).lines !== usual.lines, JSON.stringify([usual, await colors()]))
  await shot('mobile-changes-9-blue-orange.png')
  await phone.emulateMedia({ colorScheme: 'dark' })
  check('with their brighter ones on a dark phone', await until(async () => (await colors()).counts === 'rgb(96, 165, 250) / rgb(251, 146, 60)'), JSON.stringify(await colors()))
  await shot('mobile-changes-10-blue-orange-dark.png')
  await phone.emulateMedia({ colorScheme: 'light' })
  await choice.selectOption('')
  check('and red and green come back', await until(async () => JSON.stringify(await colors()) === JSON.stringify(usual)), JSON.stringify(await colors()))
  await page.keyboard.press('Escape')
  check('and those of a file\'s changes', (await tooSmall()).length === 0, (await tooSmall()).join(', '))

  await phone.goBack().catch(() => {})
  check('back goes to the files', await until(async () => (await readme.count()) === 0 && (await list.count()) === 1))
  await list.locator('.phone-file', { hasText: 'long.txt' }).click()
  const long = phone.getByRole('dialog', { name: 'long.txt' })
  check('of a very long diff the first part shows, and how many lines are missing', await until(async () => (await long.locator('.phone-unsent').innerText()) === '700 more changed lines are not shown.') && (await long.locator('.diff-line').count()) === 300, await long.innerText().then((x) => x.slice(0, 120)))
  await shot('mobile-changes-4-long.png')
  await long.getByRole('button', { name: 'Back' }).click()
  await until(async () => (await long.count()) === 0)

  // The agent goes on: read again when asked, and a file committed meanwhile leaves its group.
  writeFileSync(join(repo, 'more.md'), 'more\n')
  await list.getByRole('button', { name: 'Refresh' }).click()
  check('refreshed, it shows what changed since', await until(async () => (await rows()).some((r) => r.startsWith('more.md'))), (await rows()).join(' | '))
  await list.locator('.phone-file', { hasText: 'notes.md' }).click()
  const notes = phone.getByRole('dialog', { name: 'notes.md' })
  await until(async () => (await notes.locator('.diff-line.add').count()) === 1)
  check('a new file shows all its lines', (await notes.locator('.diff-line.add').innerText()).includes('first note'))
  await notes.getByRole('button', { name: 'Back' }).click()
  await until(async () => (await notes.count()) === 0)
  await list.getByRole('button', { name: 'Back' }).click()
  check('back once more is the chat, where it was left', await until(async () => (await list.count()) === 0) && (await chat.getAttribute('data-same')) === 'yes' && (await places()) === place, `${place} → ${await places()}`)
  check('which can be used again', await phone.evaluate(() => !document.getElementById('root').inert))
  await phone.goBack().catch(() => {})
  check('and back from the chat is the list of sessions', await until(async () => (await phone.locator('.phone-sessions').count()) > 0))

  // Sent with no connection at all, and the page closed: the words are there when it is opened again.
  const readWords = async () => {
    await phone.locator('.phone-session', { hasText: 'Home page' }).click()
    await bar.click()
    await pr.getByRole('button', { name: 'Read the description, comments and reviews' }).click()
    return until(async () => (await box.inputValue()) === 'Only for number seven.')
  }
  check('words not sent are there after going elsewhere', await readWords())
  const sentBefore = writes().length
  await phone.route('**/api/pr-comment', (route) => route.abort())
  await sendIt.click()
  await until(async () => (await pr.innerText()).includes('it is not known whether the comment was sent'))
  await phone.unroute('**/api/pr-comment')
  await phone.reload()
  await phone.locator('.phone-session', { hasText: 'Home page' }).waitFor()
  check('and after the page was closed with no connection', await readWords() && writes().length === sentBefore)
  await sendIt.click()
  check('sent then, they are posted once and leave the box', await until(async () => (await pr.innerText()).includes('Comment sent.')) && writes().length === sentBefore + 1 && writes().at(-1).body === 'Only for number seven.' && (await box.count()) === 0, JSON.stringify(writes().at(-1)))
  // In Japanese, what a review came to is in Japanese too.
  await page.evaluate(() => window.oyakata.setLanguage('ja'))
  await phone.reload()
  await phone.locator('.phone-session', { hasText: 'Home page' }).click()
  await bar.click()
  const words = phone.locator('.phone-checks > .phone-new')
  await words.click()
  const said = phone.locator('.phone-pr-words')
  check('in Japanese a review’s state is too', await until(async () => (await said.innerText()).includes('bob · 変更要求')) && !/changes requested/i.test(await said.innerText()), (await said.innerText().catch(() => 'none')).slice(0, 300))
  const add = said.locator('.phone-pr-add')
  await add.locator('.phone-new').click()
  await add.locator('textarea').fill('ありがとうございます。テストを足しました。')
  await phone.locator('.phone-files').evaluate((el) => { el.scrollTop = 0 })
  await shot('mobile-changes-8-ja-comment.png')
  await add.locator('textarea').fill('')
  await add.locator('.phone-new').last().click()
  await said.locator('li', { hasText: 'Please add a test' }).evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await shot('mobile-changes-10-ja-markdown.png')
  await said.locator('h3').scrollIntoViewIfNeeded()
  await said.locator('h3').evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await shot('mobile-changes-9-ja-lines.png')
  await page.evaluate(() => window.oyakata.setLanguage('en'))
  await phone.reload()
  await until(async () => (await phone.locator('.phone-sessions').count()) > 0)

  await phone.locator('.phone-session', { hasText: 'No repository' }).click()
  await phone.locator('.phone-chat').waitFor()
  await phone.waitForTimeout(1500)
  check('a session whose folder is in no repository has no such line', (await bar.count()) === 0)
  check('a shell not started says where it can be used', await until(async () => (await phone.locator('.phone-terminal').innerText()).includes('This terminal is unavailable. Open it on the computer to use it.')), await phone.locator('.phone-chat').innerText())
  // The computer not answering is not a shell to open.
  await phone.route('**/api/terminal**', (route) => route.abort())
  check('with no answer from the computer it says no more than that', await until(async () => (await phone.locator('.phone-terminal .phone-note').innerText()).trim() === 'This terminal is unavailable.'), await phone.locator('.phone-terminal').innerText())
  await phone.unroute('**/api/terminal**')

  // Of a session on another machine they are asked for there once opened: not connected, it says so, and never that nothing changed.
  const line = phone.locator('.phone-changes')
  const over = phone.locator('.phone-over')
  for (const [title, machine] of [['Over there', 'dev-box'], ['In WSL', 'Ubuntu']]) {
    await phone.goBack().catch(() => {})
    await phone.locator('.phone-session', { hasText: title }).click()
    const before = asked.length
    check(`a session on ${machine} offers its changes and files there`, await until(async () => (await line.innerText()).startsWith(`Changes on ${machine}`) && (await phone.locator('.phone-files-line').innerText()).startsWith(`Files on ${machine}`)), await phone.locator('.phone-chat').innerText())
    await phone.waitForTimeout(500)
    check('and asks for nothing before', asked.length === before)
    await line.click()
    check('not connected, the changes say so', await until(async () => (await over.innerText()).includes('That machine is not connected.')) && !(await over.innerText()).includes('No changes'), await over.innerText())
    await phone.goBack()
    await until(async () => (await over.count()) === 0)
    await phone.locator('.phone-files-line').click()
    check('and so do the files', await until(async () => (await over.innerText()).includes('That machine is not connected.')) && !/empty|could not/.test(await over.innerText()), await over.innerText())
    await phone.goBack()
    await until(async () => (await over.count()) === 0)
  }
  await phone.goBack().catch(() => {})
  await page.evaluate(() => window.oyakata.setLanguage('ja'))
  await phone.reload()
  await phone.locator('.phone-session', { hasText: 'Over there' }).click()
  check('in Japanese too', await until(async () => (await line.innerText()).startsWith('dev-box の変更')), await phone.locator('.phone-chat').innerText())
  await shot('mobile-changes-11-elsewhere-ja.png')
  await line.click()
  await until(async () => (await over.innerText()).includes('接続先とつながっていません'))
  await shot('mobile-changes-12-not-connected-ja.png')
  await phone.goBack()
  await until(async () => (await over.count()) === 0)
  await page.evaluate(() => window.oyakata.setLanguage('en'))
  await phone.goBack().catch(() => {})
  await phone.reload()
  await until(async () => (await phone.locator('.phone-sessions').count()) > 0)

  // A pull request with no checks, in a folder with nothing changed, is there to read and answer too.
  await phone.goBack().catch(() => {})
  await phone.locator('.phone-session', { hasText: 'Still' }).click()
  check('with no file changed, the line above names the pull request', await until(async () => {
    const shown = (await bar.count()) === 1 && (await bar.innerText()).replace(/\s+/g, ' ').trim().startsWith('Pull request #9')
    // Asked again, as when the page is come back to, until the computer has read it.
    if (!shown) await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    return shown
  }, 30_000), await bar.innerText().catch(() => 'none'))
  await bar.click()
  const bare = list.getByRole('region', { name: 'Pull request #9' })
  check('with no checks it says nothing of them', await until(async () => (await bare.count()) === 1) && !/passed|failed|running/.test(await bare.innerText()) && (await bare.locator('li').count()) === 0 && (await bare.innerText()).replace(/\s+/g, ' ').startsWith('Nothing changed Draft Pull request #9'), await list.innerText())
  await bare.getByRole('button', { name: 'Read the description, comments and reviews' }).click()
  check('what was said there is read', await until(async () => (await bare.innerText()).includes('Is this one still needed?')), await bare.innerText())
  await bare.getByRole('button', { name: 'Add a comment' }).click()
  await bare.getByRole('textbox', { name: 'Comment' }).fill('Yes, keep it.')
  await bare.getByRole('button', { name: 'Send comment' }).click()
  check('and answered', await until(async () => (await bare.innerText()).includes('Comment sent.')) && writes().at(-1).url === 'https://github.com/example/web/pull/9' && writes().at(-1).body === 'Yes, keep it.', JSON.stringify(writes().at(-1)))
  await shot('mobile-changes-7-no-checks.png')

  // What the page never asks for, asked all the same.
  const token = await phone.evaluate(() => localStorage.getItem('oyakata-phone-token'))
  const ask = async (query, headers = { authorization: `Bearer ${token}` }) => {
    const res = await fetch(`${base}/api/changes?${query}`, { headers })
    return { status: res.status, body: await res.text() }
  }
  check('without a phone’s token the changes are refused', (await ask('session=s_page', {})).status === 401)
  const ignored = await ask('session=s_page&group=uncommitted&path=.env')
  check('a file git ignores is not read', ignored.status === 200 && ignored.body === '{"diff":null}', ignored.body.slice(0, 80))
  check('nor one outside the folder', (await ask(`session=s_page&group=uncommitted&path=${encodeURIComponent('../state.json')}`)).status === 400)
  const unknown = await ask('session=s_none')
  check('a session that is not there has no changes', unknown.status === 200 && JSON.parse(unknown.body).changes.total.files === 0, unknown.body.slice(0, 80))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
