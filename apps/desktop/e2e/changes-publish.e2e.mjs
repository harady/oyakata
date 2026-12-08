// Commits reviewed staged changes, pushes one ref to a local bare origin, and confirms a
// GitHub pull request against a stand-in. All repositories, data and accounts are temporary.
import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const repo = join(userData, 'work')
const origin = join(userData, 'bare origin')
const changedOrigin = join(userData, 'changed origin')
const other = join(userData, 'other checkout')
const emptyRepo = join(userData, 'first commit')
const fixture = join(userData, 'github.json')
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
writeFileSync(join(emptyRepo, 'initial.txt'), 'First work\n')
git(userData, ['init', '-q', '--bare', origin])
git(userData, ['init', '-q', '--bare', changedOrigin])
for (const file of ['picked.txt', 'private.txt']) writeFileSync(join(repo, file), 'base\n')
git(repo, ['add', 'picked.txt', 'private.txt'])
git(repo, ['commit', '-qm', 'Base'])
git(repo, ['switch', '-qc', branch])
git(repo, ['branch', 'unrelated-local'])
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
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [{ id: 's_work', vendor: 'shell', cwd: repo, title: 'Work checkout', createdAt: 1 },
    { id: 's_empty', vendor: 'shell', cwd: emptyRepo, title: 'First checkout', createdAt: 2 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_work', tabs: ['s_work', 's_empty'] } }],
  activeWorkbenchId: 'wb_main',
}))

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_USER_DATA: userData,
  GIT_ALLOW_PROTOCOL: 'file', OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_CREATE_PR: fixture,
} })
let failures = 0
const check = (name, ok) => {
  if (!ok) failures++
  console.log((ok ? 'PASS ' : 'FAIL ') + name)
}
const published = (oid, login = 'fixture-author', base = 'main') =>
  writeFileSync(fixture, JSON.stringify({ login, repo: 'example/test-app', published: oid, base, url: 'https://github.com/example/test-app/pull/42' }))
const commits = (cwd) => git(cwd, ['rev-parse', 'HEAD'])
const reads = () => existsSync(writesPath) ? readFileSync(writesPath, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []

try {
  const page = await app.firstWindow()
  await page.locator('.sidebar').waitFor()
  await page.keyboard.press(command('Control+Shift+D'))
  const sidebar = page.getByRole('complementary', { name: 'Files, changes and history' })
  const scope = sidebar.getByRole('combobox', { name: 'Show uncommitted changes' })
  await scope.selectOption('unstaged')
  const stage = (file) => sidebar.getByRole('button', { name: 'Stage ' + file, exact: true })
  await stage('picked.txt').click()
  await stage('picked.txt').waitFor({ state: 'detached' })
  writeFileSync(join(repo, 'picked.txt'), 'working after stage\n')
  const old = commits(repo)
  const commit = sidebar.getByRole('button', { name: 'Commit…', exact: true })
  const commitDialog = page.getByRole('dialog', { name: 'Commit staged changes' })
  const message = commitDialog.getByRole('textbox', { name: 'Commit message' })
  await commit.click()
  await message.fill('Stale selection')
  check('the commit lists the selected staged file only', await commitDialog.getByText('picked.txt', { exact: true }).isVisible() &&
    await commitDialog.getByText('private.txt', { exact: true }).count() === 0)
  git(repo, ['add', 'private.txt'])
  await commitDialog.getByRole('button', { name: 'Commit', exact: true }).click()
  await commitDialog.getByRole('alert').getByText(/branch or its changes changed/).waitFor()
  check('a changed index is rejected before committing', commits(repo) === old)
  await commitDialog.getByRole('button', { name: 'Cancel' }).click()
  git(repo, ['reset', '-q', '--', 'private.txt'])
  await commit.click()
  await message.fill('Rejected commit')
  await commitDialog.getByRole('button', { name: 'Commit', exact: true }).click()
  await commitDialog.getByRole('alert').getByText(/Fixture rejected the message/).waitFor()
  check('a Git hook rejection preserves both the head and the typed message', commits(repo) === old &&
    await message.inputValue() === 'Rejected commit')
  await message.fill('Commit the staged version\n\nFrom the changes panel.')
  await commitDialog.getByRole('button', { name: 'Commit', exact: true }).click()
  await sidebar.getByText('Commit created.', { exact: true }).waitFor()
  const committed = commits(repo)
  check('the commit includes only the staged file and staged version', committed !== old &&
    git(repo, ['show', 'HEAD:picked.txt']) === 'chosen' && git(repo, ['show', 'HEAD:private.txt']) === 'base' &&
    git(repo, ['diff', '--cached', '--name-only']) === '' &&
    readFileSync(join(repo, 'picked.txt'), 'utf8') === 'working after stage\n')
  check('the multiline commit message is used', git(repo, ['show', '-s', '--format=%B']).includes('From the changes panel.'))

  await sidebar.getByRole('button', { name: 'Push…', exact: true }).click()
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
  await sidebar.getByRole('button', { name: 'Push…', exact: true }).click()
  await push.getByRole('button', { name: 'Push to origin' }).click()
  await push.getByRole('alert').getByText(/Fixture refused the branch/).waitFor()
  check('a refused push shows the reason Git gave under the explanation', !git(origin, ['for-each-ref', '--format=%(refname)']) &&
    await push.getByRole('alert').getByText(/Git could not push the branch/).isVisible() &&
    (await push.getByRole('alert').textContent()).includes('pre-receive hook declined'))
  const shot = await app.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.invalidate()
    await new Promise((done) => setTimeout(done, 300))
    return (await contents.capturePage()).toPNG().toString('base64')
  })
  mkdirSync(join(appDir, '..', '..', '.scratch', 'e2e'), { recursive: true })
  writeFileSync(join(appDir, '..', '..', '.scratch', 'e2e', 'changes-publish-refused.png'), Buffer.from(shot, 'base64'))
  await push.getByRole('button', { name: 'Cancel' }).click()
  writeFileSync(preReceive, '#!/bin/sh\nexit 0\n')
  const prePush = join(hooks, 'pre-push')
  writeFileSync(prePush, '#!/bin/sh\necho "Fixture check failed on stdout"\nexit 1\n')
  chmodSync(prePush, 0o755)
  await sidebar.getByRole('button', { name: 'Push…', exact: true }).click()
  await push.getByRole('button', { name: 'Push to origin' }).click()
  await push.getByRole('alert').getByText(/Fixture check failed on stdout/).waitFor()
  check('a local hook that writes its reason to standard output is shown too', !git(origin, ['for-each-ref', '--format=%(refname)']))
  await push.getByRole('button', { name: 'Cancel' }).click()
  writeFileSync(prePush, '#!/bin/sh\nexit 0\n')
  await sidebar.getByRole('button', { name: 'Push…', exact: true }).click()
  await push.getByRole('button', { name: 'Push to origin' }).click()
  await sidebar.getByText('Branch pushed to origin.', { exact: true }).waitFor()
  check('only the chosen branch was pushed to the temporary origin', git(origin, ['for-each-ref', '--format=%(refname)']) === headRef &&
    git(origin, ['rev-parse', headRef]) === committed)
  git(userData, ['clone', '-q', '-b', branch, origin, other])
  git(other, ['config', 'user.name', 'Other Developer'])
  git(other, ['config', 'user.email', 'other@example.com'])
  git(other, ['config', 'commit.gpgsign', 'false'])
  git(other, ['commit', '--allow-empty', '-qm', 'Advance the remote'])
  git(other, ['push', '-q', 'origin', branch])
  const remoteHead = commits(other)
  await sidebar.getByRole('button', { name: 'Push…', exact: true }).click()
  await push.getByRole('button', { name: 'Push to origin' }).click()
  await push.getByRole('alert').getByText(/Origin has different commits/).waitFor()
  check('an older branch cannot overwrite the new remote commit', git(origin, ['rev-parse', headRef]) === remoteHead)
  await push.getByRole('button', { name: 'Cancel' }).click()

  // This origin exercises URL parsing. GitHub and remote network transport are both stood in for.
  git(repo, ['remote', 'set-url', 'origin', 'https://github.com/example/test-app.git'])
  published('0'.repeat(40))
  const create = sidebar.getByRole('button', { name: 'Create pull request…', exact: true })
  const pr = page.getByRole('dialog', { name: 'Create pull request' })
  await create.click()
  await pr.getByRole('alert').getByText(/Push this branch/).waitFor()
  check('pull request creation requires the checked commit to be published', reads().length === 0)
  await pr.getByRole('button', { name: 'Cancel' }).click()
  published(committed)
  await create.click()
  await pr.getByText(/@fixture-author using gh/).waitFor()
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
  await pr.getByRole('button', { name: 'Create pull request', exact: true }).click()
  await pr.waitFor({ state: 'hidden', timeout: 10_000 }).catch(async (error) => {
    throw new Error(`The pull request form stayed open: ${await pr.getByRole('alert').allTextContents()}`, { cause: error })
  })
  await sidebar.getByRole('status').filter({ hasText: 'Pull request created.' }).waitFor()
  check('the approved title and description reach the stand-in for the exact repo and account', reads().length === 1 &&
    reads()[0].login === 'fixture-author' && reads()[0].repo === 'example/test-app' && reads()[0].head === branch &&
    reads()[0].title === 'Publish selected changes' && reads()[0].body.includes('\n\nThe second paragraph.'))

  await page.locator('.pane .tab-title', { hasText: /^First checkout$/ }).click()
  await scope.selectOption('unstaged')
  await stage('initial.txt').click()
  await stage('initial.txt').waitFor({ state: 'detached' })
  await commit.click()
  await message.fill('First commit')
  await commitDialog.getByRole('button', { name: 'Commit', exact: true }).click()
  await sidebar.getByText('Commit created.', { exact: true }).waitFor()
  check('staging and committing also work in a repository with no previous commits',
    git(emptyRepo, ['show', '-s', '--format=%s']) === 'First commit')
} finally {
  await app.close()
}
console.log(failures ? failures + ' failed' : 'all passed')
process.exit(failures ? 1 : 0)
