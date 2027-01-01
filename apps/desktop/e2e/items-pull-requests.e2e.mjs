// End-to-end check of the pull requests on the items' page: those of every repository sessions work in,
// in groups by what each waits for, and what can be done about one there. Drives a build with Playwright.
//
//   pnpm build && pnpm e2e items-pull-requests
//
// gh is stood in for by files; the agents are a stand-in that only draws a prompt.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const data = tempFolder()
const file = (name, value) => {
  const path = join(data, name)
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value))
  return path
}

// Two repositories, each with worktrees on branches that have an open pull request.
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' })
const worktrees = {}
for (const [name, branches] of [['web', ['search', 'order', 'draft', 'cache']], ['api', ['keys']]]) {
  const root = join(data, name)
  mkdirSync(root)
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'remote', 'add', 'origin', `https://github.com/example/${name}.git`)
  git(root, 'commit', '-q', '--allow-empty', '-m', 'first')
  for (const branch of branches) {
    const path = join(data, `${name}-${branch}`)
    git(root, 'worktree', 'add', '-q', '-b', branch, path)
    worktrees[branch] = { root, path, branch }
  }
}
const url = (repo, n) => `https://github.com/example/${repo}/pull/${n}`
const listed = (repo, number, headRefName, title, more = {}) => ({ headRefName, number, state: 'OPEN', isDraft: false, url: url(repo, number), updatedAt: '2026-11-30T00:00:00Z', title, ...more })
const pulls = file('pulls.json', {
  web: [listed('web', 128, 'search', 'Suggest searches sooner'), listed('web', 131, 'order', 'Keep the order of the list'), listed('web', 133, 'draft', 'Send attachments first', { isDraft: true }), listed('web', 140, 'cache', 'Keep the results')],
  api: [listed('api', 77, 'keys', 'Refuse old keys')],
})
const run = (name, conclusion) => ({ name, status: 'COMPLETED', conclusion })
const rollup = (...nodes) => ({ contexts: { pageInfo: { hasNextPage: false }, nodes } })
const node = (repo, number, title, more = {}) => ({ number, title, url: url(repo, number), state: 'OPEN', isDraft: false, updatedAt: new Date(Date.now() - number * 60_000).toISOString(), author: { login: 'me' }, mergeable: 'MERGEABLE', reviewDecision: null, statusCheckRollup: rollup(run('test', 'SUCCESS')), ...more })
const answer = (reviewed = {}) => ({ data: {
  mine: { nodes: [
    node('web', 128, 'Suggest searches sooner', { statusCheckRollup: rollup(run('test', 'FAILURE'), run('lint', 'SUCCESS')) }),
    node('web', 131, 'Keep the order of the list', reviewed),
    node('web', 133, 'Send attachments first', { isDraft: true }),
    node('web', 140, 'Keep the results', { statusCheckRollup: rollup(run('test', 'FAILURE')) }),
    node('api', 77, 'Refuse old keys', { mergeable: 'CONFLICTING' }),
    // No conflict, but the rules of its base branch hold it back.
    node('api', 78, 'Name the keys', { mergeStateStatus: 'BLOCKED' }),
    // The search may still give one merged a moment ago.
    node('api', 70, 'Merged just now', { state: 'MERGED' }),
  ] },
  asked: { nodes: [node('api', 80, 'Limit the answers', { author: { login: 'bea' }, reviewDecision: 'REVIEW_REQUIRED' })] },
} })
const personal = file('personal.json', answer())
// All that is open in the one repository, for when the list is narrowed to it: one of them another's.
const inWeb = (number, title, author, headRefName) => ({ number, title, url: url('web', number), isDraft: false, author: { login: author }, headRefName, baseRefName: 'main', isCrossRepository: false,
  updatedAt: '2026-11-30T00:00:00Z', reviewDecision: '', reviewRequests: [], statusCheckRollup: [] })
const repository = file('repository.json', { login: 'me', pulls: [inWeb(128, 'Suggest searches sooner', 'me', 'search'), inWeb(151, 'Tidy the settings page', 'carl', 'tidy')] })
const HEAD = 'c'.repeat(40)
const land = file('land.json', { login: 'me', repo: { allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: false },
  pull: { number: 131, state: 'open', merged: false, draft: false, title: 'Keep the order of the list', mergeable_state: 'clean', head: { sha: HEAD }, user: { login: 'me' } } })
const fake = file('fake-agent.mjs', "process.stdout.write('stand-in ready\\r\\n> ')\nsetInterval(() => {}, 1000)\n")
const session = (id, title, tree) => ({ id, vendor: 'claude', cwd: tree.path, title, createdAt: 1, view: 'terminal', existingWorktree: tree })
file('state.json', {
  version: 2,
  sessions: [session('s_search', 'Better search', worktrees.search), session('s_order', 'List order', worktrees.order), session('s_draft', 'Attachments', worktrees.draft), session('s_keys', 'Key change', worktrees.keys), session('s_cache', 'Result cache', worktrees.cache)],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.6, 0.2, 0.2], children: [{ kind: 'pane', id: 'p_1', sessionId: 's_order' }, { kind: 'pane', id: 'p_2', sessionId: 's_search' }, { kind: 'pane', id: 'p_3', sessionId: 's_cache' }] } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node "${fake}"` } },
})
// Auto-fix is on for two of them, both at rest: it has sent all it may for the one, and nothing yet for the other.
const watch = (id, number, by, fixWakes) => ({ id, root: worktrees.search.root, number, by: `session:${by}`, signals: ['checks', 'review'], until: Number.MAX_SAFE_INTEGER, draft: true, createdAt: 1,
  memory: { started: true, head: '', failures: [], seen: [], fixWakes, commentWakes: 0, readFailures: 0 } })
file('pull-request-watches.json', { version: 1, watches: [watch('w1', 128, 's_search', 5), watch('w2', 140, 's_cache', 0)] })

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await fn()) return true
  return false
}
const launch = (language) => electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: {
    ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, CLAUDE_CONFIG_DIR: join(data, 'claude-home'),
    OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_PULL_REQUEST_CHECKS: file('checks.json', {}), OYAKATA_E2E_PERSONAL_PULL_REQUESTS: personal, OYAKATA_E2E_PULL_REQUEST_LAND: land, OYAKATA_E2E_PROJECT_PULL_REQUESTS: repository,
    OYAKATA_E2E_CHECK_LOGS: file('logs.json', {}),
  },
})
const shoot = async (app, name) => writeFileSync(join(shotsDir, name), Buffer.from(await app.evaluate(async ({ BrowserWindow }) => {
  const wc = BrowserWindow.getAllWindows()[0].webContents
  wc.invalidate()
  await new Promise((r) => setTimeout(r, 400))
  return (await wc.capturePage()).toPNG().toString('base64')
}), 'base64'))

let app = await launch('en')
try {
  const page = await app.firstWindow()
  await page.locator('.sidebar').waitFor({ timeout: 40_000 })
  const entry = page.locator('.sidebar .side-nav', { hasText: 'Items' })
  check('with no item yet, the page is offered all the same, as items are added there', await until(async () => (await entry.count()) === 1, 30_000))
  await entry.click()
  const list = page.locator('.items-page')
  const group = (key) => list.locator(`.items-group[data-group="${key}"]`)
  const rows = async (key) => (await group(key).locator('.items-row').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim())
  check('it shows the pull requests once a session has an open one', await until(async () => (await group('needs-work').count()) === 1, 30_000), await list.innerText())
  const work = await rows('needs-work')
  check('what needs work, of both repositories and one of no session, the last changed first',
    work.length === 3 && /api #77 Refuse old keys Conflicts with its base branch Key change/.test(work[0]) && /api #80 Limit the answers Asks for your review.* @bea/.test(work[1]) && /web #128 Suggest searches sooner Checks failed: test Better search/.test(work[2]), JSON.stringify(work))
  const waits = await until(async () => (await rows('waiting')).some((r) => /web #140 Keep the results Checks failed: test · Auto-fix is on Result cache/.test(r)))
  check('one Auto-fix has yet to ask about waits for it; the one it has asked all it may about is above, for a person', waits && (await rows('needs-work')).some((r) => r.includes('#128')), JSON.stringify([await rows('waiting'), await rows('needs-work')]))
  const ready = await rows('ready')
  check('one its base branch does not take yet waits, and is not called ready', (await rows('waiting')).some((r) => /api #78 Name the keys Blocked by the rules of its base branch/.test(r)), JSON.stringify(await rows('waiting')))
  check('what can be merged, saying that nobody reviewed it', ready.length === 1 && /web #131 Keep the order of the list Checks passed · not reviewed List order/.test(ready[0]), JSON.stringify(ready))
  check('drafts, folded at first', (await group('draft').count()) === 1 && (await group('draft').getAttribute('open')) === null)
  check('one merged a moment ago is not among them', !(await list.innerText()).includes('Merged just now'))
  await shoot(app, 'items-pull-requests.png')

  await group('needs-work').locator('.items-pick', { hasText: '#128' }).click()
  const detail = group('needs-work').locator('.items-detail')
  check('one opens to its failing check and what can be done', (await detail.innerText()).includes('test') && (await detail.getByRole('button', { name: 'Open on GitHub' }).count()) === 1 &&
    (await detail.getByRole('button', { name: 'Fix failing checks' }).count()) === 1 && (await detail.getByRole('button', { name: 'Merge…' }).count()) === 0, await detail.innerText())
  await shoot(app, 'items-pull-requests-open.png')

  const narrowing = list.locator('.items-narrow')
  const chooser = narrowing.getByRole('combobox', { name: 'Repository' })
  check('it can be narrowed to any of the repositories', (await chooser.locator('option').allTextContents()).join() === 'All repositories,example/api,example/web')
  await chooser.selectOption({ label: 'example/web' })
  check('one repository shows its own, and those of others after them', await until(async () => (await rows('others')).some((r) => r.startsWith('web #151 Tidy the settings page'))) && !(await list.innerText()).includes('api #'), await list.innerText())
  await shoot(app, 'items-pull-requests-repository.png')
  // Merged on GitHub while narrowed: the next read of the overview takes it from this list too.
  const merged = answer()
  merged.data.mine.nodes = merged.data.mine.nodes.filter((n) => n.number !== 128)
  writeFileSync(personal, JSON.stringify(merged))
  const branches = readFileSync(pulls, 'utf8')
  const open = JSON.parse(branches)
  writeFileSync(pulls, JSON.stringify({ ...open, web: open.web.filter((p) => p.number !== 128) }))
  writeFileSync(repository, JSON.stringify({ login: 'me', pulls: [inWeb(151, 'Tidy the settings page', 'carl', 'tidy')] }))
  // As the window coming back two minutes later; only the page's clock is moved, and put back.
  await page.evaluate(() => {
    const real = Date.now
    Date.now = () => real() + 121_000
    window.dispatchEvent(new Event('focus'))
    Date.now = real
  })
  // The main process keeps an overview for a while, so ask again until it has read anew.
  check('one merged meanwhile goes at the next read, narrowed too', await until(async () => {
    await page.evaluate(() => {
      const real = Date.now
      Date.now = () => real() + 600_000 + performance.now()
      window.dispatchEvent(new Event('focus'))
      Date.now = real
    })
    return !(await list.innerText()).includes('#128')
  }, 150_000) && (await list.innerText()).includes('#151'), await list.innerText())
  writeFileSync(personal, JSON.stringify(answer()))
  writeFileSync(pulls, branches)
  writeFileSync(repository, JSON.stringify({ login: 'me', pulls: [inWeb(128, 'Suggest searches sooner', 'me', 'search'), inWeb(151, 'Tidy the settings page', 'carl', 'tidy')] }))
  await list.getByRole('button', { name: 'Refresh' }).click()
  await until(async () => (await list.innerText()).includes('#128'))
  await chooser.selectOption({ label: 'All repositories' })
  check('all of them again, without those of others', await until(async () => (await group('others').count()) === 0 && (await list.innerText()).includes('api #77')))

  check('nothing is said of more while all are listed', !(await list.innerText()).includes('There are more on GitHub'))
  const many = answer({ reviewDecision: 'APPROVED' })
  many.data.mine.issueCount = 73
  writeFileSync(personal, JSON.stringify(many))
  await list.getByRole('button', { name: 'Refresh' }).click()
  check('refreshed, it says what GitHub says now', await until(async () => /Checks passed · approved/.test((await rows('ready'))[0] ?? '')), JSON.stringify(await rows('ready')))

  check('and that GitHub has more than are read', (await list.innerText()).includes('only the 50 last changed'), await list.innerText())
  await shoot(app, 'items-pull-requests-more.png')

  await group('ready').locator('.items-pick').click()
  await group('ready').getByRole('button', { name: 'Merge…' }).click()
  const merge = page.getByRole('dialog', { name: 'Merge pull request #131' })
  await merge.getByRole('button', { name: 'Create a merge commit' }).waitFor()
  const writes = () => (existsSync(land + '.writes') ? readFileSync(land + '.writes', 'utf8').trim().split('\n').map(JSON.parse) : [])
  check('merging goes through the same confirmation, and writes nothing before it', writes().length === 0)
  await merge.getByRole('button', { name: 'Create a merge commit' }).click()
  check('then merges it', await until(async () => (await merge.count()) === 0) && writes().at(-1)?.merge === 'repos/example/web/pulls/131' && writes().at(-1)?.head === HEAD, JSON.stringify(writes()))

  // A session's long name leaves room for why its pull request is there, also in a narrow window.
  const room = await group('needs-work').locator('.items-pick', { hasText: '#77' }).evaluate(async (row) => {
    const list = row.closest('.items-page')
    list.style.width = '560px'
    const owner = row.querySelector('.items-owner')
    const was = owner.textContent
    owner.textContent = 'Rework how the search results are kept and put in order'
    const seen = { said: row.querySelector('.items-said').clientWidth, over: row.scrollWidth - row.clientWidth }
    owner.textContent = was
    list.style.width = ''
    return seen
  })
  check('a long name of a session leaves room for the reason', room.said > 40 && room.over <= 0, JSON.stringify(room))

  await list.getByRole('radio', { name: /^Items/ }).click()
  check('the items are one press away', await until(async () => (await list.innerText()).includes('No items yet')))
  await list.getByRole('radio', { name: /^Pull requests/ }).click()
  await group('needs-work').locator('.items-pick', { hasText: '#77' }).click()
  await group('needs-work').getByRole('button', { name: 'Open session' }).click()
  check('its session opens', await until(async () => (await page.locator('.pane .tab-title', { hasText: 'Key change' }).count()) === 1))
  await app.close()

  // In Japanese too, the reasons as well.
  writeFileSync(personal, JSON.stringify(answer()))
  app = await launch('ja')
  const again = await app.firstWindow()
  await again.locator('.sidebar .side-nav', { hasText: '案件' }).click({ timeout: 40_000 })
  const text = () => again.locator('.items-page').innerText()
  check('in Japanese, the groups and the reasons are', await until(async () => /対応が必要/.test(await text()) && /チェック失敗：test/.test(await text()) && /あなたへのレビュー依頼/.test(await text())), await text())
  await shoot(app, 'items-pull-requests-ja.png')
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
