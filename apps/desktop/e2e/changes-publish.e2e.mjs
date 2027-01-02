// Commits reviewed staged changes, pushes one ref to a local bare origin, and confirms a
// GitHub pull request against a stand-in. All repositories, data and accounts are temporary.
import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { pressInRow } from './changeRow.mjs'
import { command } from './commandKey.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const shotsDir = resolve(appDir, '..', '..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const repo = join(userData, 'work')
const origin = join(userData, 'bare origin')
const changedOrigin = join(userData, 'changed origin')
const other = join(userData, 'other checkout')
const emptyRepo = join(userData, 'first commit')
const single = join(userData, 'single branch')
const project = join(userData, 'sample project')
const linked = join(userData, 'linked')
const fixture = join(userData, 'github.json')
const createRepo = join(userData, 'create-repository.json')
const writesPath = fixture + '.writes'
const pulls = join(userData, 'pulls.json')
const branch = 'feature/publish-example'
const headRef = 'refs/heads/' + branch
const git = (cwd, args, expected = 0) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_ALLOW_PROTOCOL: 'file' } })
  if (result.status !== expected) throw new Error(result.stderr || result.error || 'Unexpected Git result')
  return result.stdout.trim()
}
const init = (cwd) => {
  mkdirSync(cwd)
  git(cwd, ['init', '-qb', 'main'])
  git(cwd, ['config', 'user.name', 'Test Developer'])
  git(cwd, ['config', 'user.email', 'test@example.com'])
  git(cwd, ['config', 'commit.gpgsign', 'false'])
}
init(repo)
init(emptyRepo)
init(project)
git(project, ['commit', '--allow-empty', '-qm', 'First commit'])
git(project, ['worktree', 'add', '-q', '-b', 'topic', linked])
writeFileSync(join(emptyRepo, 'initial.txt'), 'First work\n')
git(userData, ['init', '-q', '--bare', origin])
git(userData, ['init', '-q', '--bare', changedOrigin])
for (const file of ['picked.txt', 'private.txt']) writeFileSync(join(repo, file), 'base\n')
git(repo, ['add', 'picked.txt', 'private.txt'])
git(repo, ['commit', '-qm', 'Base'])
git(repo, ['switch', '-qc', branch])
git(repo, ['branch', 'unrelated-local'])
git(userData, ['clone', '-q', '--single-branch', repo, single])
git(single, ['config', 'user.name', 'Test Developer'])
git(single, ['config', 'user.email', 'test@example.com'])
git(single, ['config', 'commit.gpgsign', 'false'])
git(repo, ['remote', 'add', 'origin', origin])
writeFileSync(join(repo, 'picked.txt'), 'chosen\n')
writeFileSync(join(repo, 'private.txt'), 'unselected\n')
const hooks = join(repo, '.git', 'hooks')
mkdirSync(hooks, { recursive: true })
const commitMsg = join(hooks, 'commit-msg')
git(repo, ['config', 'core.hooksPath', hooks])
writeFileSync(commitMsg, '#!/bin/sh\nif grep -q "Rejected commit" "$1"; then\n  echo "Fixture rejected the message" >&2\n  exit 1\nfi\n')
chmodSync(commitMsg, 0o755)
writeFileSync(pulls, '[]')
const views = join(userData, 'views.json')
writeFileSync(views, '{}')
// Claude Code, as a stand-in that only stays alive: the session is there to receive a message in its box.
writeFileSync(join(userData, 'fake-claude.mjs'), `const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0) }
setInterval(() => {}, 1000)
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [{ id: 's_work', vendor: 'shell', cwd: repo, title: 'Work checkout', createdAt: 1 },
    { id: 's_empty', vendor: 'shell', cwd: emptyRepo, title: 'First checkout', createdAt: 2 },
    { id: 's_single', vendor: 'shell', cwd: single, title: 'Single branch', createdAt: 4 },
    { id: 's_linked', vendor: 'shell', cwd: linked, title: 'Linked checkout', createdAt: 5 },
    { id: 's_agent', vendor: 'claude', cwd: repo, title: 'Agent chat', createdAt: 3, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_work', tabs: ['s_work', 's_empty', 's_agent', 's_single', 's_linked'] } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: process.platform === 'win32' ? `node "${join(userData, 'fake-claude.mjs')}"` : `node '${join(userData, 'fake-claude.mjs')}'` } },
}))

const trace = join(userData, 'git-trace.json')
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, GIT_TRACE2_EVENT: trace.replaceAll('\\', '/'),
  OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_USER_DATA: userData,
  GIT_ALLOW_PROTOCOL: 'file', OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_CREATE_PR: fixture, OYAKATA_E2E_PULL_REQUEST_VIEW: views,
  OYAKATA_E2E_CREATE_REPOSITORY: createRepo,
} })
let failures = 0
const check = (name, ok) => {
  if (!ok) failures++
  console.log((ok ? 'PASS ' : 'FAIL ') + name)
}
const published = (oid, login = 'fixture-author', base = 'main') =>
  writeFileSync(fixture, JSON.stringify({ login, repo: 'example/test-app', published: oid, base, url: 'https://github.com/example/test-app/pull/42' }))
const commits = (cwd) => git(cwd, ['rev-parse', 'HEAD'])
const until = async (what, fn, ms = 15_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return
    await new Promise((done) => setTimeout(done, 150))
  }
  throw new Error('Did not show: ' + what)
}
const reads = () => existsSync(writesPath) ? readFileSync(writesPath, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []

try {
  const page = await app.firstWindow()
  await page.locator('.sidebar').waitFor()
  await page.keyboard.press(command('Control+Shift+D'))
  const sidebar = page.getByRole('complementary', { name: 'Files, changes and history' })
  const stage = (file) => sidebar.getByRole('button', { name: 'Stage ' + file, exact: true })
  await pressInRow(stage('picked.txt'))
  await stage('picked.txt').waitFor({ state: 'detached' })
  writeFileSync(join(repo, 'picked.txt'), 'working after stage\n')
  const old = commits(repo)
  const next = sidebar.locator('[data-publish-next]')
  await next.getByText('Commit', { exact: true }).waitFor()
  check('uncommitted changes make Commit the one main button, and Push stays', await next.count() === 1 &&
    await sidebar.getByRole('button', { name: /^Push…?$/ }).isVisible())
  check('no pull request is offered where origin is not on GitHub', await sidebar.getByRole('button', { name: /^Create pull request…?$/ }).count() === 0)
  const commit = sidebar.locator('[data-publish-next="commit"], [data-publish-action="commit"]')
  const publish = sidebar.getByRole('button', { name: 'Publish to GitHub…', exact: true })
  check('an origin keeps Push in its usual place', await publish.count() === 0)
  const commitDialog = page.getByRole('dialog', { name: 'Commit staged changes' })
  const message = commitDialog.getByRole('textbox', { name: 'Commit message' })
  // As where a repository for work would get the personal email.
  git(repo, ['config', 'user.email', 'private@example.com'])
  await commit.click()
  const emailNote = commitDialog.getByRole('note').filter({ hasText: 'This commit uses' })
  await emailNote.waitFor()
  check('an email not committed with here yet is said, with the usual one', (await emailNote.innerText()) === 'This commit uses private@example.com. Your earlier commits in this repository use test@example.com.')
  await message.fill('Add the sign-in page')
  await captureWindow(app, join(shotsDir, 'commit-email.png'))
  check('and the commit can be made all the same', await commitDialog.getByRole('button', { name: 'Commit', exact: true }).isEnabled())
  await commitDialog.getByRole('button', { name: 'Cancel' }).click()
  git(repo, ['config', 'user.email', 'test@example.com'])
  await commit.click()
  await message.fill('Stale selection')
  check('nothing is said of the usual one', (await emailNote.count()) === 0)
  check('the commit lists the selected staged file only', await commitDialog.getByText('picked.txt', { exact: true }).isVisible() &&
    await commitDialog.getByText('private.txt', { exact: true }).count() === 0)
  git(repo, ['add', 'private.txt'])
  await commitDialog.getByRole('button', { name: 'Commit', exact: true }).click()
  await commitDialog.getByRole('alert').getByText(/branch or its changes changed/).waitFor()
  check('a changed index is rejected before committing', commits(repo) === old)
  await commitDialog.getByRole('button', { name: 'Cancel' }).click()
  git(repo, ['reset', '-q', '--', 'private.txt'])
  await commit.click()
  await until('the message written, when the dialog is opened again', async () => await message.inputValue() === 'Stale selection')
  await message.fill('Rejected commit')
  await commitDialog.getByRole('button', { name: 'Commit', exact: true }).click()
  await commitDialog.getByRole('alert').getByText(/Fixture rejected the message/).waitFor()
  check('a Git hook rejection preserves both the head and the typed message', commits(repo) === old &&
    await message.inputValue() === 'Rejected commit')
  // The same refusal, in a chat session of this folder: its agent can be asked to fix what the hook found.
  await commitDialog.getByRole('button', { name: 'Cancel' }).click()
  await page.locator('.pane .tab-title', { hasText: /^Agent chat$/ }).click()
  await commit.click()
  await message.fill('Rejected commit')
  await commitDialog.getByRole('button', { name: 'Commit', exact: true }).click()
  await commitDialog.getByRole('alert').getByText(/Fixture rejected the message/).waitFor()
  await commitDialog.getByRole('button', { name: 'Ask the agent to fix this' }).click()
  await commitDialog.waitFor({ state: 'hidden' })
  const asked = page.locator('.composer textarea')
  await asked.waitFor()
  await until('the message for the agent', async () => (await asked.inputValue()).includes('Fixture rejected the message'))
  const draft = await asked.inputValue()
  check('the hook output and the rule not to bypass it are put in the agent\'s box, unsent', commits(repo) === old &&
    draft.includes('Do not bypass the check') && draft.includes('Output of the failed commit'))
  await asked.fill('')
  await page.locator('.pane .tab-title', { hasText: /^Work checkout$/ }).click()
  // A pre-commit hook that takes long (a repository's tests): the commit waits for it, and Stop commit ends it with git.
  const slash = (path) => path.replace(/\\/g, '/')
  const commitStarted = join(userData, 'commit-hook-started')
  const commitGoOn = join(userData, 'commit-hook-go-on')
  const commitEnded = join(userData, 'commit-hook-ended')
  const preCommit = join(hooks, 'pre-commit')
  writeFileSync(preCommit, `#!/bin/sh\necho started > "${slash(commitStarted)}"\necho "Fixture lint still running"\nwhile [ ! -f "${slash(commitGoOn)}" ]; do sleep 1; done\necho ended > "${slash(commitEnded)}"\nexit 0\n`)
  chmodSync(preCommit, 0o755)
  await commit.click()
  await message.fill('Commit after a slow hook')
  await commitDialog.getByRole('button', { name: 'Commit', exact: true }).click()
  await until('a commit whose hook runs long can be stopped from its button', async () => existsSync(commitStarted) && await commitDialog.getByRole('button', { name: 'Stop commit' }).isEnabled())
  await until('a commit that takes a while says for how long, and what its hook last wrote', async () =>
    /Committing for \d+s/.test(await commitDialog.getByRole('status').innerText()) && /Fixture lint still running/.test(await commitDialog.getByRole('status').innerText()), 20_000)
  check('a commit that takes a while says for how long, and what its hook last wrote', true)
  await commitDialog.getByRole('button', { name: 'Stop commit' }).click()
  await commitDialog.getByRole('alert').getByText('The commit was stopped. Nothing was committed.').waitFor()
  check('stopped, it says nothing was committed, and nothing was', commits(repo) === old)
  writeFileSync(commitGoOn, '')
  await new Promise((done) => setTimeout(done, 3000))
  check('and its hook was ended with it, not left running', !existsSync(commitEnded))
  check('and no index lock is left behind', !existsSync(join(repo, '.git', 'index.lock')))
  rmSync(preCommit)
  await commitDialog.getByRole('button', { name: 'Cancel' }).click()
  await commit.click()
  await message.fill('Commit the staged version\n\nFrom the changes panel.')
  await commitDialog.getByRole('button', { name: 'Commit', exact: true }).click()
  await sidebar.getByText('Commit created.', { exact: true }).waitFor()
  await until('the keys on a step of the panel after a commit', () => page.evaluate(() => !!document.activeElement?.closest('.changes-publish-actions')))
  const committed = commits(repo)
  check('the commit includes only the staged file and staged version', committed !== old &&
    git(repo, ['show', 'HEAD:picked.txt']) === 'chosen' && git(repo, ['show', 'HEAD:private.txt']) === 'base' &&
    git(repo, ['diff', '--cached', '--name-only']) === '' &&
    readFileSync(join(repo, 'picked.txt'), 'utf8') === 'working after stage\n')
  check('the multiline commit message is used', git(repo, ['show', '-s', '--format=%B']).includes('From the changes panel.'))

  // Nothing is left to commit, so the push is what comes next.
  writeFileSync(join(repo, 'picked.txt'), 'chosen\n')
  writeFileSync(join(repo, 'private.txt'), 'base\n')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await next.getByText('Push', { exact: true }).waitFor()
  check('after the commit, Push is the one main button and it opens the push', await next.count() === 1)
  await next.click()
  const push = page.getByRole('dialog', { name: 'Push branch to origin' })
  await push.getByText(/Push feature\/publish-example to origin/).waitFor()
  check('push waits for confirmation and presents the destination', (await push.textContent()).includes('bare origin') &&
    !git(origin, ['for-each-ref', '--format=%(refname)']))
  git(repo, ['remote', 'set-url', 'origin', changedOrigin])
  await push.getByRole('button', { name: 'Push to origin' }).click()
  await push.getByRole('alert').getByText(/branch or its changes changed/).waitFor()
  check('changing origin after confirmation leaves both destinations untouched',
    !git(origin, ['for-each-ref', '--format=%(refname)']) && !git(changedOrigin, ['for-each-ref', '--format=%(refname)']))
  await push.getByRole('button', { name: 'Cancel' }).click()
  git(repo, ['remote', 'set-url', 'origin', origin])
  const preReceive = join(origin, 'hooks', 'pre-receive')
  mkdirSync(dirname(preReceive), { recursive: true })
  git(origin, ['config', 'core.hooksPath', dirname(preReceive)])
  writeFileSync(preReceive, '#!/bin/sh\necho "Fixture refused the branch" >&2\nexit 1\n')
  chmodSync(preReceive, 0o755)
  await sidebar.getByRole('button', { name: /^Push…?$/ }).click()
  await push.getByRole('button', { name: 'Push to origin' }).click()
  await push.getByRole('alert').getByText(/Fixture refused the branch/).waitFor()
  check('a refused push shows the reason Git gave under the explanation', !git(origin, ['for-each-ref', '--format=%(refname)']) &&
    await push.getByRole('alert').getByText(/Git could not push the branch/).isVisible() &&
    (await push.getByRole('alert').textContent()).includes('pre-receive hook declined'))
  const capture = async (name) => {
    const shot = await app.evaluate(async ({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      contents.invalidate()
      await new Promise((done) => setTimeout(done, 300))
      return (await contents.capturePage()).toPNG().toString('base64')
    })
    mkdirSync(join(appDir, '..', '..', '.scratch', 'e2e'), { recursive: true })
    writeFileSync(join(appDir, '..', '..', '.scratch', 'e2e', 'changes-publish-' + name + '.png'), Buffer.from(shot, 'base64'))
  }
  await capture('refused')
  await push.getByRole('button', { name: 'Cancel' }).click()
  writeFileSync(preReceive, '#!/bin/sh\nexit 0\n')
  const prePush = join(hooks, 'pre-push')
  writeFileSync(prePush, '#!/bin/sh\necho "Fixture check failed on stdout"\nexit 1\n')
  chmodSync(prePush, 0o755)
  await sidebar.getByRole('button', { name: /^Push…?$/ }).click()
  await push.getByRole('button', { name: 'Push to origin' }).click()
  await push.getByRole('alert').getByText(/Fixture check failed on stdout/).waitFor()
  check('a local hook that writes its reason to standard output is shown too', !git(origin, ['for-each-ref', '--format=%(refname)']))
  await push.getByRole('button', { name: 'Cancel' }).click()
  // A hook that takes long (a repository's tests) in a script of its own, as hook managers run it: the
  // push waits for it, and Stop push ends it with git.
  const hookStarted = join(userData, 'hook-started')
  const hookGoOn = join(userData, 'hook-go-on')
  const hookEnded = join(userData, 'hook-ended')
  const hookScript = join(userData, 'hook-script.sh')
  writeFileSync(prePush, `#!/bin/sh\nsh -e "${slash(hookScript)}"\nexit $?\n`)
  writeFileSync(hookScript, `echo started > "${slash(hookStarted)}"\necho "Fixture tests still running"\nwhile [ ! -f "${slash(hookGoOn)}" ]; do sleep 1; done\necho ended > "${slash(hookEnded)}"\nexit 0\n`)
  await sidebar.getByRole('button', { name: /^Push…?$/ }).click()
  await push.getByRole('button', { name: 'Push to origin' }).click()
  await until('a push whose hook runs long can be stopped from its button', async () => existsSync(hookStarted) && await push.getByRole('button', { name: 'Stop push' }).isEnabled())
  await until('a push that takes a while says for how long, and what its hook last wrote', async () =>
    /Pushing for \d+s/.test(await push.getByRole('status').innerText()) && /Fixture tests still running/.test(await push.getByRole('status').innerText()), 20_000)
  check('a push that takes a while says for how long, and what its hook last wrote', true)
  await push.getByRole('button', { name: 'Stop push' }).click()
  await push.getByRole('alert').getByText('The push was stopped. Origin does not have this commit.').waitFor()
  check('stopped, it says origin does not have the commit, and it has not', !git(origin, ['for-each-ref', '--format=%(refname)']))
  writeFileSync(hookGoOn, '')
  await new Promise((done) => setTimeout(done, 3000))
  check('and its hook was ended with it, not left running', !existsSync(hookEnded))
  check('the push can be started again', await push.getByRole('button', { name: 'Push to origin' }).isEnabled())
  await push.getByRole('button', { name: 'Cancel' }).click()
  writeFileSync(prePush, '#!/bin/sh\nexit 0\n')
  await sidebar.getByRole('button', { name: /^Push…?$/ }).click()
  await push.getByRole('button', { name: 'Push to origin' }).click()
  await sidebar.getByText('Branch pushed to origin.', { exact: true }).waitFor()
  check('only the chosen branch was pushed to the temporary origin', git(origin, ['for-each-ref', '--format=%(refname)']) === headRef &&
    git(origin, ['rev-parse', headRef]) === committed)
  await until('no main button once everything is pushed', async () => (await next.count()) === 0)
  git(userData, ['clone', '-q', '-b', branch, origin, other])
  git(other, ['config', 'user.name', 'Other Developer'])
  git(other, ['config', 'user.email', 'other@example.com'])
  git(other, ['config', 'commit.gpgsign', 'false'])
  git(other, ['commit', '--allow-empty', '-qm', 'Advance the remote'])
  git(other, ['push', '-q', 'origin', branch])
  const remoteHead = commits(other)
  await sidebar.getByRole('button', { name: /^Push…?$/ }).click()
  await push.getByRole('button', { name: 'Push to origin' }).click()
  await push.getByRole('alert').getByText(/Origin has different commits/).waitFor()
  await push.getByRole('button', { name: 'Merge from origin' }).waitFor()
  check('an older branch cannot overwrite the new remote commit', git(origin, ['rev-parse', headRef]) === remoteHead)
  const askAgent = 'Ask the agent to fix this'
  check('a plain terminal, with no agent to ask, offers no such button', await push.getByRole('button', { name: askAgent }).count() === 0)
  await push.getByRole('button', { name: 'Cancel' }).click()
  // In an agent's session, it can be asked to bring in what origin has.
  await page.locator('.pane .tab-title', { hasText: /^Agent chat$/ }).click()
  const beforeAsking = commits(repo)
  await sidebar.getByRole('button', { name: /^Push…?$/ }).click()
  await push.getByRole('button', { name: 'Push to origin' }).click()
  await push.getByRole('alert').getByText(/Origin has different commits/).waitFor()
  const checkBoth = async (parent, action) => {
    const merge = parent.getByRole('button', { name: 'Merge from origin' })
    const ask = parent.getByRole('button', { name: askAgent })
    await merge.waitFor()
    await ask.waitFor()
    check(action + ' keeps the merge primary and offers asking the agent separately',
      await merge.evaluate((button) => button.classList.contains('primary')) && !await ask.evaluate((button) => button.classList.contains('primary')))
    check(action + ' keeps the error color on the message and off the agent button', await ask.evaluate((button) =>
      getComputedStyle(button).color !== getComputedStyle(button.closest('[role=alert]').querySelector('p')).color))
    await capture(action + '-both')
  }
  await checkBoth(push, 'push')
  await push.getByRole('button', { name: askAgent }).click()
  await push.waitFor({ state: 'hidden' })
  await until('the request to bring in the commits of origin', async () => (await asked.inputValue()).includes('Origin has commits on the branch ' + branch))
  const integrate = await asked.inputValue()
  check('a push stopped by the commits of origin asks the agent to bring them in and not to push, unsent',
    integrate.includes('Do not push, and never force a push') && !integrate.includes('Git hook') &&
    commits(repo) === beforeAsking && git(origin, ['rev-parse', headRef]) === remoteHead)
  await asked.fill('')
  await page.locator('.pane .tab-title', { hasText: /^Work checkout$/ }).click()

  // This origin exercises URL parsing. GitHub and remote network transport are both stood in for.
  git(repo, ['remote', 'set-url', 'origin', 'https://github.com/example/test-app.git'])
  published('0'.repeat(40))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await sidebar.locator('[data-publish-next="pr"]').waitFor()
  check('a pushed branch with no pull request makes Create pull request the one main button', await next.count() === 1)
  const createPull = sidebar.getByRole('button', { name: /^Create pull request…?$/ })
  const pr = page.getByRole('dialog', { name: 'Create pull request' })
  await createPull.click()
  await pr.getByRole('alert').getByText(/Push this branch/).waitFor()
  check('pull request creation requires the checked commit to be published', reads().length === 0)
  const createIt = pr.getByRole('button', { name: 'Create pull request', exact: true })
  const toPush = pr.getByRole('button', { name: 'Push…', exact: true })
  check('where it is not pushed, the push takes the place of creating it', await toPush.isVisible() && await createIt.count() === 0)
  await toPush.click()
  const pushInstead = page.getByRole('dialog', { name: 'Push branch to origin' })
  await pushInstead.getByText(/Push feature\/publish-example to origin/).waitFor()
  check('and it opens the push', reads().length === 0)
  await pushInstead.getByRole('button', { name: 'Cancel' }).click()
  // On the default branch there is nothing to make one from: a branch is offered.
  git(repo, ['switch', '-q', 'main'])
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await until('the panel on main', async () => (await sidebar.locator('.changes-branch-name .loc-name').innerText()) === 'main')
  await createPull.click()
  await pr.getByRole('button', { name: 'Create a branch…', exact: true }).click()
  const branchName = page.getByRole('textbox', { name: 'Search or create a branch…' })
  await until('the list of branches, ready for a name', () => branchName.evaluate((input) => input === document.activeElement))
  check('on the default branch, its window leads to the list of branches', await pr.count() === 0 && reads().length === 0)
  await page.keyboard.press('Escape')
  await branchName.waitFor({ state: 'detached' })
  git(repo, ['switch', '-q', branch])
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await sidebar.locator('[data-publish-next="pr"]').waitFor()
  published(committed)
  // The template of the base branch, as origin has it.
  const store = (args, input) => {
    const done = spawnSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true, input })
    if (done.status !== 0) throw new Error(done.stderr)
    return done.stdout.trim()
  }
  const tree = store(['mktree'], `100644 blob ${store(['hash-object', '-w', '--stdin'], '## Why\n\n- [ ] Tested\n')}\tpull_request_template.md\n`)
  store(['update-ref', 'refs/remotes/origin/main', store(['commit-tree', tree, '-m', 'Template'])])
  await createPull.click()
  await pr.getByText(/@fixture-author using gh/).waitFor()
  check('the description starts with the template of the repository',
    await pr.getByRole('textbox', { name: 'Pull request description' }).inputValue() === '## Why\n\n- [ ] Tested\n')
  store(['update-ref', '-d', 'refs/remotes/origin/main'])
  check('the account, origin, head and base are visible before submitting', reads().length === 0 &&
    await pr.getByText('From feature/publish-example into main in example/test-app').isVisible())
  await pr.getByRole('textbox', { name: 'Pull request title' }).fill('Publish selected changes')
  await pr.getByRole('textbox', { name: 'Pull request description' }).fill('The first paragraph.\n\nThe second paragraph.')
  published(remoteHead)
  await pr.getByRole('button', { name: 'Create pull request', exact: true }).click()
  await pr.getByRole('alert').getByText(/Push this branch/).waitFor()
  check('a changed published branch is refused and preserves the description', reads().length === 0 &&
    await pr.getByRole('textbox', { name: 'Pull request description' }).inputValue() === 'The first paragraph.\n\nThe second paragraph.')
  published(committed, 'different-user')
  await pr.getByRole('button', { name: 'Create pull request', exact: true }).click()
  await pr.getByRole('alert').getByText(/GitHub account changed/).waitFor()
  check('a changed account is refused and preserves the draft', reads().length === 0 &&
    await pr.getByRole('textbox', { name: 'Pull request title' }).inputValue() === 'Publish selected changes')
  published(committed)
  await pr.getByRole('button', { name: 'Cancel' }).click()
  await createPull.click()
  await pr.getByText(/@fixture-author using gh/).waitFor()
  check('the title and description written are there again when the dialog is opened again',
    await pr.getByRole('textbox', { name: 'Pull request title' }).inputValue() === 'Publish selected changes' &&
    await pr.getByRole('textbox', { name: 'Pull request description' }).inputValue() === 'The first paragraph.\n\nThe second paragraph.')
  const asDraft = pr.getByRole('checkbox', { name: 'Create as draft' })
  check('it is no draft unless chosen, and then its button says so', !(await asDraft.isChecked()) &&
    await asDraft.check().then(() => pr.getByRole('button', { name: 'Create draft pull request' }).isVisible()))
  await capture('draft')
  const rowMark = page.locator('.sidebar .session', { hasText: 'Work checkout' }).locator('.s-pr')
  const unmarked = (await rowMark.count()) === 0
  // GitHub can leave the one just made out of its list for a moment: the look that follows the
  // making reads a list without it.
  writeFileSync(pulls, '[]')
  await pr.getByRole('button', { name: 'Create draft pull request' }).click()
  await pr.waitFor({ state: 'hidden', timeout: 10_000 }).catch(async (error) => {
    throw new Error(`The pull request form stayed open: ${await pr.getByRole('alert').allTextContents()}`, { cause: error })
  })
  await sidebar.getByRole('status').filter({ hasText: 'Pull request created.' }).waitFor()
  await until('the keys on the button that opens the pull request just made', () => page.evaluate(() => document.activeElement?.textContent === 'Open the pull request' && !!document.activeElement.closest('.changes-publish-actions')))
  check('the approved title and description reach the stand-in for the exact repo and account', reads().length === 1 &&
    reads()[0].login === 'fixture-author' && reads()[0].repo === 'example/test-app' && reads()[0].head === branch &&
    reads()[0].title === 'Publish selected changes' && reads()[0].draft === true && reads()[0].body.includes('\n\nThe second paragraph.'))
  check('a pull request made keeps its title and description no more', await page.evaluate(() =>
    !Object.keys(JSON.parse(localStorage.getItem('oyakata.publishDrafts') ?? '{}')).some((key) => key.startsWith('pr\0'))))
  await until('the pull request just made on its row', async () => (await rowMark.count()) === 1 && (await rowMark.textContent()).includes('#42'))
  check('its session shows it at once, with no wait for the next look at GitHub', unmarked)
  // Time for that look to answer.
  await new Promise((done) => setTimeout(done, 2000))
  check('the list read after making it does not take it away', (await rowMark.count()) === 1 && (await rowMark.textContent()).includes('#42'))
  const madeView = page.getByRole('dialog', { name: /^Pull request #\d+$/ })
  await sidebar.getByRole('button', { name: 'Open the pull request' }).click()
  await madeView.waitFor()
  check('the one just made opens in the app', await madeView.getByText('Publish selected changes').isVisible())
  await madeView.getByRole('button', { name: 'Close', exact: true }).click()
  await until('closing it goes back to its button', () => sidebar.getByRole('button', { name: 'Open the pull request' }).evaluate((b) => b === document.activeElement))
  check('it takes the place of making one, before GitHub lists it', await createPull.count() === 0 && await sidebar.locator('[data-publish-next="pr"]').count() === 0)
  // As GitHub lists it: one that ended leaves room for another, an open one does not, whoever made it.
  // A lookup still under way answers with the list of before, so the window comes back until it shows.
  const listed = async (state) => {
    writeFileSync(pulls, JSON.stringify(state ? [{ number: 41, title: 'Made elsewhere', url: 'https://github.com/example/test-app/pull/41', state, isDraft: false,
      headRefName: branch, updatedAt: '2026-12-01T00:00:00Z' }] : []))
    await until('the panel to follow a list with ' + (state ?? 'none'), async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await new Promise((done) => setTimeout(done, 500))
      return (await createPull.count()) === (state === 'OPEN' ? 0 : 1)
    })
  }
  await sidebar.getByRole('button', { name: /^Push…?$/ }).click()
  await push.getByRole('button', { name: 'Cancel' }).click()
  // The list has the one made now, closed since: from here the list alone says.
  writeFileSync(pulls, JSON.stringify([{ number: 42, title: 'Publish selected changes', url: 'https://github.com/example/test-app/pull/42', state: 'CLOSED', isDraft: false,
    headRefName: branch, headRepositoryOwner: { login: 'example' }, updatedAt: '2026-12-01T00:00:00Z' }]))
  await until('the panel to follow the list that has the one made', async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await new Promise((done) => setTimeout(done, 500))
    return (await createPull.count()) === 1
  })
  await listed('OPEN')
  await capture('pull-request-open')
  await sidebar.getByRole('button', { name: 'Open the pull request' }).click()
  await page.getByRole('dialog', { name: 'Pull request #41' }).getByText('Made elsewhere').waitFor()
  check('an open one made elsewhere is opened, not made again', true)
  await page.getByRole('dialog', { name: 'Pull request #41' }).getByRole('button', { name: 'Close', exact: true }).click()
  await listed('MERGED')
  await listed()

  // Pull needs a branch that origin has moved on: it only fast-forwards, and refuses anything else.
  git(repo, ['remote', 'set-url', 'origin', origin])
  git(repo, ['fetch', '-q', 'origin'])
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await next.getByText('Pull', { exact: true }).waitFor()
  check('origin having a new commit makes Pull the one main button', await next.count() === 1)
  await next.click()
  await sidebar.getByText('Pulled the new commits from origin.', { exact: true }).waitFor()
  check('Pull fast-forwards to origin\'s commit', commits(repo) === remoteHead)
  git(other, ['commit', '--allow-empty', '-qm', 'Advance the remote again'])
  git(other, ['push', '-q', 'origin', branch])
  git(repo, ['commit', '--allow-empty', '-qm', 'A local commit'])
  await page.locator('.pane .tab-title', { hasText: /^Agent chat$/ }).click()
  const diverged = commits(repo)
  git(repo, ['fetch', '-q', 'origin'])
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await next.getByText('Pull', { exact: true }).waitFor()
  await next.click()
  await sidebar.getByRole('alert').getByText(/Origin has different commits/).waitFor()
  check('Pull refuses diverged commits and leaves the branch as it was, with no merge', commits(repo) === diverged &&
    git(repo, ['rev-list', '--merges', '-n', '1', 'HEAD']) === '')
  await next.getByText('Merge from origin', { exact: true }).waitFor()
  await checkBoth(sidebar, 'pull')
  git(repo, ['switch', '-qc', 'feature/looked-at'])
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await next.getByText('Push', { exact: true }).waitFor()
  await sidebar.getByRole('alert').waitFor({ state: 'detached' })
  git(repo, ['switch', '-q', branch])
  git(repo, ['branch', '-q', '-D', 'feature/looked-at'])
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await next.getByText('Pull', { exact: true }).waitFor()
  check('the refusal goes with the branch it was about', await sidebar.getByRole('alert').count() === 0)
  await next.click()
  await sidebar.getByRole('alert').getByRole('button', { name: askAgent }).click()
  await until('the same request after a refused Pull', async () => (await asked.inputValue()).includes('Origin has commits on the branch ' + branch))
  check('Pull asks the agent the same, and its message is gone from the panel', await sidebar.getByRole('alert').count() === 0 && commits(repo) === diverged)
  await asked.fill('')
  await page.locator('.pane .tab-title', { hasText: /^Work checkout$/ }).click()
  await next.getByText('Pull', { exact: true }).waitFor()
  await next.click()
  await next.getByText('Merge from origin', { exact: true }).waitFor()
  await next.click()
  await sidebar.getByText(/Nothing has been pushed yet/).waitFor()
  const incoming = commits(other)
  check('merging after Pull keeps both commits and leaves origin alone',
    git(repo, ['rev-parse', 'HEAD^1']) === diverged && git(repo, ['rev-parse', 'HEAD^2']) === incoming && git(origin, ['rev-parse', headRef]) === incoming)
  await next.getByText('Push', { exact: true }).waitFor()
  await capture('integrated')

  // A rejected push offers the same explicit merge. Conflicts stay in Changes.
  for (const [cwd, text] of [[other, 'theirs'], [repo, 'ours']]) {
    writeFileSync(join(cwd, 'both.txt'), text)
    git(cwd, ['add', 'both.txt'])
    git(cwd, ['commit', '-qm', 'Edit on ' + text])
  }
  git(other, ['push', '-q', 'origin', branch])
  const theirs = commits(other)
  await sidebar.getByRole('button', { name: /^Push…?$/ }).click()
  await push.getByRole('button', { name: 'Push to origin' }).click()
  const mergeButton = push.getByRole('button', { name: 'Merge from origin' })
  await mergeButton.waitFor()
  await capture('push-diverged')
  await mergeButton.click()
  await sidebar.getByText(/caused a conflict in one file/).waitFor()
  await sidebar.getByRole('button', { name: 'Compare and resolve both.txt' }).waitFor()
  await sidebar.getByRole('button', { name: 'Abort merge…' }).waitFor()
  check('merging after a rejected push leaves conflicts for review without pushing',
    git(repo, ['ls-files', '--unmerged']).includes('both.txt') && git(origin, ['rev-parse', headRef]) === theirs)
  await capture('integrate-conflict')
  git(repo, ['merge', '--abort'])
  git(repo, ['reset', '-q', '--hard', remoteHead])

  // Pull is always there, and checks origin itself: nothing has fetched here yet.
  const advance = (name, text) => {
    writeFileSync(join(other, name), text)
    git(other, ['add', name])
    git(other, ['commit', '-qm', 'Change ' + name])
    git(other, ['push', '-q', 'origin', branch])
    return commits(other)
  }
  const pullButton = sidebar.getByRole('button', { name: 'Pull', exact: true })
  const settle = async () => { await page.evaluate(() => window.dispatchEvent(new Event('focus'))) }
  git(repo, ['fetch', '-q', 'origin'])
  git(repo, ['reset', '-q', '--hard', 'refs/remotes/origin/' + branch])
  const fresh = advance('fresh.txt', 'fresh\n')
  await settle()
  // The reset moved HEAD: let the panel read the new state before pressing Pull.
  await new Promise((done) => setTimeout(done, 2000))
  await pullButton.waitFor()
  check('a branch origin has moved on, not yet fetched, still offers Pull (not as the main button)',
    await next.getByText('Pull', { exact: true }).count() === 0)
  await pullButton.click()
  await sidebar.getByText('Pulled the new commits from origin.', { exact: true }).waitFor({ timeout: 8000 }).catch(async (error) => {
    throw new Error('Pull did not report success: ' + (await sidebar.getByRole('alert').allTextContents()).join(' | '), { cause: error })
  })
  check('Pull fetches origin itself and brings in the new commit', commits(repo) === fresh)

  // A local file Git ignores is not overwritten by an incoming file of the same name.
  mkdirSync(join(repo, '.git', 'info'), { recursive: true })
  writeFileSync(join(repo, '.git', 'info', 'exclude'), 'ignored.txt\n')
  writeFileSync(join(repo, 'ignored.txt'), 'local only\n')
  const beforeIgnored = commits(repo)
  advance('ignored.txt', 'from origin\n')
  await settle()
  await pullButton.click()
  await sidebar.getByRole('alert').waitFor()
  check('Pull refuses to overwrite an ignored local file', commits(repo) === beforeIgnored &&
    readFileSync(join(repo, 'ignored.txt'), 'utf8') === 'local only\n')
  rmSync(join(repo, 'ignored.txt'))
  writeFileSync(join(repo, '.git', 'info', 'exclude'), '')
  await pullButton.click()
  await sidebar.getByText('Pulled the new commits from origin.', { exact: true }).waitFor()

  // merge.autoStash=true must not turn a clash into a half-applied pull.
  git(repo, ['config', 'merge.autoStash', 'true'])
  writeFileSync(join(repo, 'picked.txt'), 'local edit\n')
  const beforeStash = commits(repo)
  advance('picked.txt', 'remote edit\n')
  await settle()
  await pullButton.click()
  await sidebar.getByRole('alert').waitFor()
  check('Pull with autostash configured refuses a clashing edit: no move, no stash, edit kept', commits(repo) === beforeStash &&
    git(repo, ['stash', 'list']) === '' && readFileSync(join(repo, 'picked.txt'), 'utf8') === 'local edit\n')
  git(repo, ['checkout', '--', 'picked.txt'])
  git(repo, ['config', '--unset', 'merge.autoStash'])
  await pullButton.click()
  await sidebar.getByText('Pulled the new commits from origin.', { exact: true }).waitFor()

  // A checked state is bound to the address Pull reads from, not only the one Push writes to.
  git(repo, ['remote', 'set-url', '--push', 'origin', origin])
  const checked = await page.evaluate((folder) => window.oyakata.changesPublishState(folder), repo)
  const beforeUrl = commits(repo)
  advance('elsewhere.txt', 'from the first origin\n')
  git(repo, ['remote', 'set-url', 'origin', changedOrigin])
  const stale = await page.evaluate(([folder, revision]) => window.oyakata.pullChangesBranch(folder, revision), [repo, checked.revision])
  check('changing only the fetch address makes an earlier check stale, and nothing is brought in', stale.ok === false && commits(repo) === beforeUrl)
  git(repo, ['remote', 'set-url', 'origin', origin])
  git(repo, ['config', '--unset', 'remote.origin.pushurl'])

  // Two fetch addresses cannot be checked, so Pull does not fetch from either.
  git(repo, ['remote', 'set-url', '--add', 'origin', changedOrigin])
  const several = await page.evaluate((folder) => window.oyakata.changesPublishState(folder), repo)
  const beforeSeveral = commits(repo)
  const refused = await page.evaluate(([folder, revision]) => window.oyakata.pullChangesBranch(folder, revision), [repo, several?.revision ?? ''])
  check('with several fetch addresses Pull is refused before fetching', refused.ok === false && commits(repo) === beforeSeveral)
  git(repo, ['config', '--replace-all', 'remote.origin.url', origin])

  // Set a nonstandard default and start from the same tip in both checkouts.
  git(repo, ['push', '-q', 'origin', 'refs/heads/main:refs/heads/trunk'])
  git(origin, ['symbolic-ref', 'HEAD', 'refs/heads/trunk'])
  git(repo, ['fetch', '-q', 'origin'])
  git(repo, ['remote', 'set-head', 'origin', 'trunk'])
  git(repo, ['merge', '--ff-only', 'refs/remotes/origin/' + branch])
  const history = (action, folder = repo) => page.evaluate(async ([path, dialog]) =>
    (await window.oyakata.changesPublishState(path, dialog))?.history, [folder, action])
  check('a published tip cannot be amended', !await history('commit'))
  git(repo, ['commit', '--allow-empty', '-qm', 'Keep this message'])
  const original = commits(repo)
  const amend = commitDialog.getByRole('button', { name: 'Amend last commit…' })
  // A repository made here and pushed does not record origin's default branch, as a clone does.
  git(repo, ['remote', 'set-head', 'origin', '--delete'])
  await commit.click()
  await commitDialog.getByText(/cannot tell which branch is the default one of origin/).waitFor()
  check('with no default branch to tell, amend is not offered and the dialog says why',
    await amend.count() === 0 && !await history('commit') && !git(repo, ['for-each-ref', 'refs/remotes/origin/main', 'refs/remotes/origin/master']))
  await commitDialog.getByRole('button', { name: 'Cancel' }).click()
  git(repo, ['update-ref', 'refs/remotes/origin/main', 'refs/heads/main'])
  check('with main on origin, another branch can be amended', (await history('commit'))?.head === original)
  git(repo, ['update-ref', 'refs/remotes/origin/' + branch, original])
  check('but not once origin has the commit', !await history('commit'))
  git(repo, ['update-ref', 'refs/remotes/origin/' + branch, original + '~1'])
  git(repo, ['update-ref', '-d', 'refs/remotes/origin/main'])
  git(repo, ['remote', 'set-head', 'origin', 'trunk'])
  const amendDialog = page.getByRole('dialog', { name: 'Amend last commit?' })
  const amendNow = amendDialog.getByRole('button', { name: 'Amend last commit', exact: true })
  writeFileSync(join(repo, 'picked.txt'), 'new selection\n')
  git(repo, ['add', 'picked.txt'])
  await commit.click()
  await amend.click()
  await amendNow.waitFor()
  const target = await amendDialog.textContent()
  check('amend identifies the exact commit, subject and author before changing anything', commits(repo) === original &&
    target.includes(original.slice(0, 12)) && target.includes('Keep this message') && target.includes('Test Developer'))
  writeFileSync(join(repo, 'picked.txt'), 'revised selection\n')
  git(repo, ['add', 'picked.txt'])
  await amendNow.click()
  await amendDialog.getByRole('alert').getByText(/branch or its changes changed/).waitFor()
  check('amend refuses a changed selection', commits(repo) === original)
  await amendDialog.getByRole('button', { name: 'Cancel' }).click()
  writeFileSync(join(repo, 'picked.txt'), 'unstaged\n')
  await commit.click()
  await amend.waitFor()
  await capture('commit-options')
  await amend.click()
  await capture('amend')
  await amendNow.click()
  await sidebar.getByText('Commit amended.', { exact: true }).waitFor()
  check('a blank message keeps the old one and amend only takes staged changes',
    git(repo, ['show', '-s', '--format=%s']) === 'Keep this message' &&
    git(repo, ['show', 'HEAD:picked.txt']) === 'revised selection' &&
    git(repo, ['rev-parse', 'HEAD^']) === commits(other))
  await commit.click()
  // Nothing is staged now: every change is listed to be committed together, and the message alone can still be amended.
  const allDialog = page.getByRole('dialog', { name: 'Stage all and commit' })
  const allMessage = allDialog.getByRole('textbox', { name: 'Commit message' })
  await allMessage.fill('Updated subject')
  await allDialog.getByRole('button', { name: 'Amend last commit…' }).click()
  await amendDialog.getByText(/Changes that are not staged stay as they are/).waitFor()
  await amendNow.click()
  await sidebar.getByText('Commit amended.', { exact: true }).waitFor()
  check('a message-only amend leaves working edits out', git(repo, ['show', '-s', '--format=%s']) === 'Updated subject' &&
    git(repo, ['show', 'HEAD:picked.txt']) === 'revised selection')

  writeFileSync(join(repo, 'brand-new.txt'), 'new\n')
  await commit.click()
  const allNow = allDialog.getByRole('button', { name: 'Stage all and commit' })
  const allRow = (file) => allDialog.getByRole('listitem').filter({ hasText: file })
  await allRow('brand-new.txt').waitFor()
  check('with nothing staged, every change is listed with new files marked', await allRow('brand-new.txt').getByText('New', { exact: true }).isVisible() &&
    await allRow('picked.txt').isVisible() && await allRow('picked.txt').getByText('New', { exact: true }).count() === 0 && await allNow.isDisabled())
  await capture('stage-all')
  const beforeAll = commits(repo)
  await allMessage.fill('Everything')
  writeFileSync(join(repo, 'late.txt'), 'written while the list was open\n')
  await allNow.click()
  await allDialog.getByRole('alert').getByText(/branch or its changes changed/).waitFor()
  await allRow('late.txt').waitFor()
  check('a change made meanwhile stops it, and the list is shown again with the message kept', commits(repo) === beforeAll &&
    git(repo, ['diff', '--cached', '--name-only']) === '' && await allMessage.inputValue() === 'Everything')
  await allNow.click()
  await sidebar.getByText('Commit created.', { exact: true }).waitFor()
  check('all of what was listed is committed together', git(repo, ['status', '--porcelain']) === '' &&
    git(repo, ['show', '-s', '--format=%s']) === 'Everything' && git(repo, ['show', 'HEAD:late.txt']) !== '')
  // The commit just made is taken back, and made again from what that leaves.
  const undoCommit = commitDialog.getByRole('button', { name: 'Undo last commit' })
  const everythingMade = commits(repo)
  // The main button goes from Commit to Push meanwhile: a click before that would land on Push.
  await sidebar.locator('[data-publish-action="commit"]').waitFor()
  await commit.click()
  await message.fill('Typed before')
  await undoCommit.dblclick()
  await commitDialog.getByText('The last commit was undone. Its changes are staged.').waitFor()
  check('undo takes back the last commit, leaves its changes staged and returns its message before what was typed', commits(repo) === beforeAll &&
    git(repo, ['diff', '--cached', '--name-only', everythingMade]) === '' && git(repo, ['diff', '--name-only']) === '' &&
    await message.inputValue() === 'Everything\n\nTyped before' && await message.evaluate((box) => box === document.activeElement))
  await capture('undone')
  await undoCommit.dispatchEvent('click', { detail: 2 })
  await new Promise((done) => setTimeout(done, 1000))
  check('the second press of a double-click does not take back the commit before', commits(repo) === beforeAll && await undoCommit.isEnabled())
  await commitDialog.getByRole('button', { name: 'Cancel' }).click()
  await commit.click()
  await until('the message of the undone commit when the dialog is opened again', async () => await message.inputValue() === 'Everything\n\nTyped before')
  await message.fill('Everything')
  await commitDialog.getByRole('button', { name: 'Commit', exact: true }).click()
  await sidebar.getByText('Commit created.', { exact: true }).waitFor()
  check('and it can be committed again', git(repo, ['rev-parse', 'HEAD^{tree}', 'HEAD~1']) === git(repo, ['rev-parse', everythingMade + '^{tree}', beforeAll]))
  const keptDrafts = () => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('oyakata.publishDrafts') ?? '{}')))
  check('a message committed is kept no more', !(await keptDrafts()).some((key) => key.startsWith('commit\0')), JSON.stringify(await keptDrafts()))
  const undoable = (folder = repo) => page.evaluate(async (path) => (await window.oyakata.changesPublishState(path, 'commit'))?.undo, folder)
  const undoShown = await undoable()
  git(repo, ['commit', '--allow-empty', '-qm', 'Made meanwhile'])
  const meanwhile = commits(repo)
  const late = await page.evaluate(([folder, revision]) => window.oyakata.undoLastCommit(folder, revision), [repo, undoShown.revision])
  check('a commit made meanwhile is not taken back in its place', late.ok === false && commits(repo) === meanwhile)
  git(repo, ['reset', '-q', '--soft', 'HEAD~1'])
  git(repo, ['push', '-q', 'origin', branch])
  check('a pushed commit cannot be undone', !await undoable())
  const remoteTip = () => git(origin, ['rev-parse', headRef])
  const beforeRewrite = remoteTip()
  check('a matching branch offers neither rewrite', !await history('commit') && !await history('push'))
  await commit.click()
  await commitDialog.getByText('There is nothing to commit.', { exact: true }).waitFor()
  check('with nothing uncommitted, it says so instead of asking for files to be staged', !(await commitDialog.getByText(/Choose Unstaged changes/).count()))
  await commitDialog.getByRole('button', { name: 'Cancel' }).click()
  git(repo, ['commit', '--amend', '-qm', 'Rewritten outside the panel'])
  await settle()
  await next.getByText('Pull', { exact: true }).waitFor()
  await pullButton.click()
  await sidebar.getByRole('alert').getByText(/rewritten locally/).waitFor()
  check('a refused pull after rewriting does not offer to merge the old tip', await sidebar.getByRole('button', { name: 'Merge from origin' }).count() === 0)
  const openLease = async () => {
    await sidebar.getByRole('button', { name: /^Push…?$/ }).click()
    await push.getByRole('button', { name: 'Force push with lease…' }).click()
  }
  const lease = page.getByRole('dialog', { name: 'Force push with lease?' })
  const force = lease.getByRole('button', { name: 'Force push with lease', exact: true })
  const cancelLease = lease.getByRole('button', { name: 'Cancel' })
  await sidebar.getByRole('button', { name: /^Push…?$/ }).click()
  const leaseOption = push.getByRole('button', { name: 'Force push with lease…' })
  await leaseOption.waitFor()
  await capture('push-options')
  await push.getByRole('button', { name: 'Push to origin' }).click()
  await push.getByRole('alert').getByText(/rewritten locally/).waitFor()
  check('a refused push after rewriting keeps the merge out and the lease available',
    await push.getByRole('button', { name: 'Merge from origin' }).count() === 0 && await leaseOption.isEnabled())
  await leaseOption.click()
  await capture('lease')
  const preview = await lease.textContent()
  check('the lease confirmation identifies the destination and both tips, with Cancel focused',
    preview.includes('origin/' + branch) && preview.includes(beforeRewrite.slice(0, 12)) &&
    preview.includes(commits(repo).slice(0, 12)) && await cancelLease.evaluate((b) => b === document.activeElement))
  await cancelLease.click()
  check('cancel leaves origin alone', remoteTip() === beforeRewrite)
  await page.locator('.pane .tab-title', { hasText: /^Agent chat$/ }).click()
  writeFileSync(prePush, '#!/bin/sh\necho "Review the rewritten commit"\nexit 1\n')
  await openLease()
  await force.click()
  await lease.getByRole('alert').getByText(/Review the rewritten commit/).waitFor()
  await lease.getByRole('button', { name: 'Ask the agent to fix this' }).click()
  await lease.waitFor({ state: 'hidden' })
  await until('the rejected push in the agent draft', async () => (await asked.inputValue()).includes('Review the rewritten commit'))
  check('a refused lease push leaves the hook output in an unsent draft',
    remoteTip() === beforeRewrite && (await asked.inputValue()).includes('Output of the failed push'))
  await asked.fill('')
  writeFileSync(prePush, '#!/bin/sh\nexit 0\n')
  writeFileSync(preReceive, '#!/bin/sh\necho "Remote branch is protected" >&2\nexit 1\n')
  await openLease()
  await force.click()
  await lease.getByRole('alert').getByText(/Remote branch is protected/).waitFor()
  check('a server refusal also offers help without moving the branch', remoteTip() === beforeRewrite &&
    await lease.getByRole('button', { name: 'Ask the agent to fix this' }).isVisible())
  await cancelLease.click()
  writeFileSync(preReceive, '#!/bin/sh\nexit 0\n')
  await page.locator('.pane .tab-title', { hasText: /^Work checkout$/ }).click()
  await openLease()
  await force.click()
  await sidebar.getByText('Branch pushed to origin.', { exact: true }).waitFor()
  check('a confirmed rewrite updates the reviewed branch', remoteTip() === commits(repo) && remoteTip() !== beforeRewrite)
  const commands = readFileSync(trace, 'utf8')
  check('Git received the exact reviewed lease', commands.includes('"--force-with-lease=' + headRef + ':' + beforeRewrite + '"') &&
    !commands.includes('"--force-with-lease"') && !commands.includes('"--force"'))

  git(other, ['fetch', '-q', 'origin'])
  git(other, ['merge', '--ff-only', 'refs/remotes/origin/' + branch])
  git(repo, ['commit', '--amend', '-qm', 'Another rewrite'])
  await openLease()
  git(origin, ['symbolic-ref', 'HEAD', headRef])
  await force.click()
  await lease.getByRole('alert').getByText(/branch or its changes changed/).waitFor()
  check('a changed default branch stops the push and hides the action even with a stale origin/HEAD',
    remoteTip() === commits(other) && !await history('push'))
  await cancelLease.click()
  git(origin, ['symbolic-ref', 'HEAD', 'refs/heads/trunk'])
  await openLease()
  const peer = advance('peer.txt', 'peer work\n')
  await force.click()
  await lease.getByRole('alert').getByText(/branch or its changes changed/).waitFor()
  check('a peer push stops a pending rewrite even before fetch', remoteTip() === peer)
  git(repo, ['fetch', '-q', 'origin'])
  await force.click()
  await lease.getByRole('alert').getByText(/branch or its changes changed/).waitFor()
  check('a background fetch cannot renew a lease or turn peer divergence into a rewrite',
    remoteTip() === peer && !await history('push'))
  await cancelLease.click()

  // A fork's pull request goes directly to a local branch, outside refs/remotes.
  git(other, ['commit', '--allow-empty', '-qm', 'Contributor work'])
  git(other, ['push', '-q', 'origin', 'HEAD:refs/pull/17/head'])
  git(repo, ['fetch', '-q', 'origin', 'pull/17/head:refs/heads/pr-17'])
  git(repo, ['restore', '--', 'picked.txt'])
  git(repo, ['switch', '-q', 'pr-17'])
  const fork = await page.evaluate((folder) => window.oyakata.changesPublishState(folder, 'commit'), repo)
  check('a directly fetched pull request tip cannot be amended', fork?.branch === 'pr-17' && !fork.history &&
    commits(repo) === commits(other) && !git(repo, ['branch', '-r', '--contains', 'HEAD']))
  git(repo, ['commit', '--allow-empty', '-qm', 'Local follow-up'])
  check('a local follow-up on the same branch can be amended', (await history('commit'))?.head === commits(repo))

  // The single-branch clone pushes to the temporary work repository. Its new branch is
  // outside the fetch mapping, so even a successful push creates no tracking ref.
  git(single, ['switch', '-qc', 'new-topic'])
  git(single, ['commit', '--allow-empty', '-qm', 'New topic'])
  const pushed = await page.evaluate(async (folder) => {
    const state = await window.oyakata.changesPublishState(folder)
    return window.oyakata.pushChangesBranch(folder, state.revision)
  }, single)
  const narrow = await page.evaluate((folder) => window.oyakata.changesPublishState(folder, 'commit'), single)
  check('a successful push from a single-branch clone cannot expose amend for the published tip',
    pushed.ok && git(repo, ['rev-parse', 'refs/heads/new-topic']) === commits(single) &&
    git(single, ['symbolic-ref', 'refs/remotes/origin/HEAD']) === 'refs/remotes/origin/' + branch &&
    !git(single, ['branch', '-r', '--contains', 'HEAD']) && narrow?.branch === 'new-topic' && !narrow.history)

  await page.locator('.pane .tab-title', { hasText: /^First checkout$/ }).click()
  await pressInRow(stage('initial.txt'))
  await stage('initial.txt').waitFor({ state: 'detached' })
  await commit.click()
  await message.fill('First commit')
  await commitDialog.getByRole('button', { name: 'Commit', exact: true }).click()
  await sidebar.getByText('Commit created.', { exact: true }).waitFor()
  check('staging and committing also work in a repository with no previous commits',
    git(emptyRepo, ['show', '-s', '--format=%s']) === 'First commit')
  check('main does not offer amend even without an origin', !await history('commit', emptyRepo))
  check('the first commit cannot be undone', !await undoable(emptyRepo))
  const firstCommit = commits(emptyRepo)
  for (const subject of ['Second', 'Third']) git(emptyRepo, ['commit', '--allow-empty', '-qm', subject])
  for (const subject of ['Third', 'Second']) {
    const last = await undoable(emptyRepo)
    const taken = last && await page.evaluate(([folder, revision]) => window.oyakata.undoLastCommit(folder, revision), [emptyRepo, last.revision])
    check('on main too, one after another: ' + subject, last?.subject === subject && taken?.ok === true)
  }
  check('back to the first commit', commits(emptyRepo) === firstCommit)

  // gh is a stand-in. The repositories it returns are temporary bare directories.
  const privateRemote = join(userData, 'private.git')
  const publicRemote = join(userData, 'public.git')
  for (const dir of [privateRemote, publicRemote]) git(userData, ['init', '-q', '--bare', dir])
  const account = (overrides = {}) => writeFileSync(createRepo,
    JSON.stringify({ login: 'example-owner', remote: privateRemote, ...overrides }))
  const creations = () => existsSync(createRepo + '.writes')
    ? readFileSync(createRepo + '.writes', 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []
  const create = page.getByRole('dialog', { name: 'Publish to GitHub' })
  const name = create.getByRole('textbox', { name: 'Repository name' })
  const visibility = create.getByRole('combobox', { name: 'Visibility' })
  const submit = create.getByRole('button', { name: 'Create and push' })
  const pushButton = sidebar.getByRole('button', { name: /^Push…?$/ })
  await publish.waitFor()
  check('Publish replaces Push when there are no remotes', !await pushButton.count())
  for (const [error, guide] of [['missing-cli', /cli.github.com/], ['authentication', /gh auth login/]]) {
    account({ error })
    await publish.click()
    await create.getByRole('alert').getByText(guide).waitFor()
    check(error + ' shows guidance without a create action', !await submit.count())
    await page.keyboard.press('Escape')
  }
  account()
  await publish.click()
  await name.waitFor()
  check('the dialog shows the owner, folder name, branch and private default',
    (await create.textContent()).includes('@example-owner') && (await create.textContent()).includes('main') &&
    await name.inputValue() === 'first-commit' && await visibility.inputValue() === 'private')
  await name.fill('example-project')
  await capture('repository')
  await visibility.selectOption('public')
  await create.getByRole('alert').getByText(/Anyone.*earlier versions and deleted files/).waitFor()
  await create.getByRole('button', { name: 'Cancel' }).click()
  check('cancel does not create or connect a repository', !creations().length && !git(emptyRepo, ['remote']))
  await publish.click()
  check('reopening always starts private', await visibility.inputValue() === 'private')
  await name.fill('../other')
  await submit.click()
  await create.getByRole('alert').getByText(/Choose a repository name/).waitFor()
  await name.fill('example-project')
  account({ login: 'another-owner' })
  await submit.click()
  await create.getByRole('alert').getByText(/account changed/).waitFor()
  account()
  git(emptyRepo, ['remote', 'add', 'upstream', origin])
  await submit.click()
  await create.getByRole('alert').getByText(/branch or its changes changed/).waitFor()
  await page.keyboard.press('Escape')
  await pushButton.waitFor()
  check('an invalid name, a switched account and even a non-origin remote stop creation',
    !creations().length && !await publish.count() && git(emptyRepo, ['remote']) === 'upstream')
  git(emptyRepo, ['remote', 'remove', 'upstream'])
  await settle()
  await publish.click()
  await name.fill('example-project')
  git(emptyRepo, ['commit', '-qm', 'New tip', '--allow-empty'])
  await submit.click()
  await create.getByRole('alert').getByText(/branch or its changes changed/).waitFor()
  check('a new commit requires a fresh review', !creations().length)
  await page.keyboard.press('Escape')

  const block = join(privateRemote, 'hooks', 'pre-receive')
  mkdirSync(dirname(block), { recursive: true })
  git(privateRemote, ['config', 'core.hooksPath', dirname(block)])
  writeFileSync(block, '#!/bin/sh\necho "First push refused" >&2\nexit 1\n')
  chmodSync(block, 0o755)
  await publish.click()
  await name.fill('example-project')
  await submit.click()
  await create.getByRole('alert').getByText(/First push refused/).waitFor()
  const [first] = creations()
  check('a failed first push keeps origin, the private choice and no duplicate create button',
    first?.private === true && first.login === 'example-owner' && first.name === 'example-project' &&
    !await submit.count() && git(emptyRepo, ['remote', 'get-url', 'origin']) === privateRemote)
  await page.keyboard.press('Escape')
  writeFileSync(block, '#!/bin/sh\nexit 0\n')
  await pushButton.click()
  await push.getByRole('button', { name: 'Push to origin' }).click()
  await sidebar.getByText('Branch pushed to origin.', { exact: true }).waitFor()
  check('ordinary Push retries without creating again', creations().length === 1 &&
    git(privateRemote, ['rev-parse', 'refs/heads/main']) === commits(emptyRepo))
  git(emptyRepo, ['remote', 'remove', 'origin'])
  git(emptyRepo, ['branch', 'keep-local'])
  account({ remote: publicRemote })
  await settle()
  await publish.click()
  await name.fill('example-public')
  await visibility.selectOption('public')
  await capture('repository-public')
  await submit.click()
  await sidebar.getByText('Repository published to GitHub.', { exact: true }).waitFor()
  await pushButton.waitFor()
  check('explicit public choice pushes just the reviewed branch and restores Push',
    creations().length === 2 && creations()[1].private === false && !await publish.count() &&
    git(publicRemote, ['for-each-ref', '--format=%(refname)']) === 'refs/heads/main' &&
    git(publicRemote, ['rev-parse', 'refs/heads/main']) === commits(emptyRepo))

  await page.locator('.pane .tab-title', { hasText: /^Linked checkout$/ }).click()
  const newRemote = join(userData, 'new.git')
  git(userData, ['init', '-q', '--bare', newRemote])
  const remoteUrl = 'https://github.com/example-owner/sample-project'
  for (const reply of ['lost', 'mismatch']) {
    account({ remote: newRemote, reply })
    await publish.click()
    await name.waitFor()
    check('a linked checkout suggests the main folder and explains the default branch',
      await name.inputValue() === 'sample-project' && (await create.textContent()).includes('topic will become the default'))
    await submit.click()
    const warning = create.getByRole('alert')
    await warning.getByText(reply === 'lost' ? /may have created/ : /may exist/).waitFor()
    check(reply + ' response asks for a GitHub check and cannot be submitted again',
      (await warning.textContent()).includes(remoteUrl) && !await submit.count() &&
      !git(linked, ['remote']) && !git(newRemote, ['for-each-ref']))
    await page.keyboard.press('Escape')
  }

  // Wait for the stand-in to receive the POST, then move HEAD before returning its answer.
  account({ remote: newRemote, reply: 'hold' })
  const requests = creations().length
  await publish.click()
  await submit.click()
  await until('repository creation request', async () => creations().length === requests + 1)
  git(linked, ['commit', '--allow-empty', '-qm', 'Concurrent commit'])
  writeFileSync(createRepo + '.ready', 'ok')
  await create.getByRole('alert').getByText(/The branch changed/).waitFor()
  check('a concurrent commit leaves origin connected without pushing either tip',
    git(linked, ['remote', 'get-url', 'origin']) === newRemote && !git(newRemote, ['for-each-ref']) && !await submit.count())
  await page.keyboard.press('Escape')
  await pushButton.click()
  await push.getByRole('button', { name: 'Push to origin' }).click()
  await sidebar.getByText('Branch pushed to origin.', { exact: true }).waitFor()
  check('ordinary Push can send the new tip after review without another creation',
    creations().length === requests + 1 && git(newRemote, ['rev-parse', 'refs/heads/topic']) === commits(linked))

  // The buttons that come with the answer about the branch must not push the files down once they are shown.
  const firstRowPlaces = async () => {
    await sidebar.getByRole('tab', { name: /^Files/ }).click()
    await sidebar.locator('.changes-publish-actions').waitFor({ state: 'detached' })
    await page.evaluate(() => {
      window.rowPlaces = new Set()
      const look = () => {
        const row = document.querySelector('.changes-file-row')
        if (row && getComputedStyle(row).visibility === 'visible') window.rowPlaces.add(Math.round(row.getBoundingClientRect().top))
        window.rowLook = requestAnimationFrame(look)
      }
      look()
    })
    await sidebar.getByRole('tab', { name: /^Changes/ }).click()
    // Until the folder has been read again: what is shown before that holds the buttons off.
    await sidebar.locator('[data-publish-pull]:not([disabled])').waitFor()
    await page.waitForTimeout(100)
    return page.evaluate(() => { cancelAnimationFrame(window.rowLook); return [...window.rowPlaces] })
  }
  writeFileSync(join(linked, 'new.txt'), 'new\n')
  await sidebar.locator('.changes-file-row', { hasText: 'new.txt' }).waitFor()
  const together = await firstRowPlaces()
  check('the files are shown where they stay, with the buttons beside a branch without a base on origin', together.length === 1)
  git(linked, ['update-ref', 'refs/remotes/origin/main', 'main'])
  const foretold = await firstRowPlaces()
  check('and at once, with room for the buttons, where the list tells which will come', foretold.length === 1)
  // Gone while the list was out of sight: nothing is left held for a total that will not come.
  rmSync(join(linked, 'new.txt'))
  await firstRowPlaces()
  await sidebar.locator('.changes-file-row', { hasText: 'new.txt' }).waitFor({ state: 'detached' })
  check('no empty line is left for a total once there is nothing to count', await sidebar.locator('.changes-total[aria-hidden]').count() === 0)
} finally {
  await app.close()
}
console.log(failures ? failures + ' failed' : 'all passed')
process.exit(failures ? 1 : 0)
