// Conflict markers left in a file that clashed: asked about before it is staged or committed, and
// only there.

import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { spawnSyncHidden } from './shared/hiddenChild.ts'

// What a commit does not need: the app's saved state, GitHub and the agents that draft texts.
loadAsBuilt({
  './appState': 'export const savedSettings = () => ({}); export const sessionById = () => undefined',
  './pullRequests': 'export const createGitHubPullRequest = 0, createGitHubRepository = 0, prepareGitHubPullRequest = 0, repositoryOwner = 0',
  './draftAgent': 'export const askAgentOnce = 0, DRAFT_AGENTS = [], isDraftAgent = () => false',
})
const { continueGitOperation, gitOperation, setSessionFolders, stageChangeFile } = await import('./main/changes.ts')
const { clashIn } = await import('./main/conflictMarks.ts')
const { commitEverything } = await import('./main/changePublish.ts')
const { noteTrustSettings } = await import('./main/folderTrust.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-conflict-marks-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5 }))
noteTrustSettings({ commands: {}, trustedFolders: [base] })

/** A repository whose `main` and `side` changed the same line of each file. */
function repository(name: string, files: string[], end = '\n') {
  const root = join(base, name)
  mkdirSync(join(root, 'docs'), { recursive: true })
  const git = (args: string[], fails = false) => {
    const run = spawnSyncHidden('git', args, { cwd: root, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } })
    if (!fails && run.status !== 0) {
      // A commit that finds nothing staged says so on stdout only.
      const now = spawnSyncHidden('git', ['status', '--porcelain=v2', '--branch'], { cwd: root, encoding: 'utf8' })
      assert.fail([`git ${args.join(' ')} ended with ${run.status}`, run.error, run.stdout, run.stderr, 'git status:', now.stdout, now.stderr].filter(Boolean).join('\n'))
    }
    return String(run.stdout)
  }
  const write = (text: string, only = files) => { for (const file of only) writeFileSync(join(root, file), ['first', text, 'last', ''].join(end)) }
  git(['init', '-q', '-b', 'main'])
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['core.autocrlf', 'false']]) git(['config', key!, value!])
  write('start')
  // A guide about markers, which never clashes.
  writeFileSync(join(root, 'docs', 'guide.md'), '<<<<<<< HEAD\nyours\n=======\ntheirs\n>>>>>>> side\n')
  git(['add', '.'])
  git(['commit', '-q', '-m', 'Start'])
  git(['switch', '-q', '-c', 'side'])
  write('side')
  git(['commit', '-q', '-a', '-m', 'Side'])
  git(['switch', '-q', 'main'])
  write('main')
  git(['commit', '-q', '-a', '-m', 'Main'])
  setSessionFolders([root])
  return { root, git, write }
}

test('a file that clashed is staged with its markers only when that is meant', async () => {
  const odd = 'docs/日本 [1].txt'
  const { root, git, write } = repository('stage', ['a.txt', 'b.txt', odd], '\r\n')
  git(['merge', 'side'], true)
  assert.equal(await stageChangeFile(root, true, 'a.txt', undefined), 'marks')
  assert.equal(await stageChangeFile(root, true, odd, undefined), 'marks')
  assert.equal(git(['ls-files', '--resolve-undo']), '', 'nothing was staged')
  // Resolved: staged with no question.
  write('both', ['b.txt', odd])
  assert.equal(await stageChangeFile(root, true, 'b.txt', undefined), 'ok')
  assert.equal(await stageChangeFile(root, true, odd, undefined), 'ok')
  // One that did not clash holds such lines for a reason of its own.
  writeFileSync(join(root, 'docs', 'guide.md'), readFileSync(join(root, 'docs', 'guide.md'), 'utf8') + 'more\n')
  assert.equal(await stageChangeFile(root, true, 'docs/guide.md', undefined), 'ok')
  // Meant: staged, and not asked about again when the merge is carried on.
  assert.equal(await stageChangeFile(root, true, 'a.txt', undefined, true), 'ok')
  assert.equal(await continueGitOperation(root, 'merge', (await gitOperation(root))!.token), 'ok')
  assert.match(git(['show', 'HEAD:a.txt']), /^<<<<<<< HEAD/m)
})

test('markers staged by anyone are named before a merge or a rebase is carried on', async () => {
  const { root, git, write } = repository('continue', ['a.txt', 'b.txt'])
  git(['merge', 'side'], true)
  write('both', ['b.txt'])
  git(['add', '.'])
  const token = (await gitOperation(root))!.token
  assert.deepEqual(await continueGitOperation(root, 'merge', token), { marks: ['a.txt'] })
  assert.equal((await gitOperation(root))?.token, token, 'the merge still goes on')
  assert.equal(await continueGitOperation(root, 'merge', token, true), 'ok')
  git(['reset', '-q', '--hard', 'HEAD~1'])

  git(['switch', '-q', 'side'])
  git(['rebase', 'main'], true)
  git(['add', '.'])
  const step = (await gitOperation(root))!.token
  assert.deepEqual(await continueGitOperation(root, 'rebase', step), { marks: ['a.txt', 'b.txt'] })
  write('both')
  git(['add', '.'])
  assert.equal(await continueGitOperation(root, 'rebase', step), 'ok')
})

test('the sides of a clash are named, the other way round in a rebase', async () => {
  const { root, git, write } = repository('sides', ['a.txt'])
  const repo = { top: root, gitDir: join(root, '.git') }
  assert.equal(await clashIn(repo, 'a.txt'), null, 'nothing clashes yet')
  git(['merge', 'side'], true)
  assert.deepEqual(await clashIn(repo, 'a.txt'), { head: 'main', own: null })
  assert.equal(await clashIn(repo, 'docs/guide.md'), null, 'a file that only holds such lines')
  write('both')
  assert.deepEqual(await clashIn(repo, 'a.txt'), { head: 'main', own: null }, 'until it is staged')
  git(['add', '.'])
  assert.equal(await clashIn(repo, 'a.txt'), null)
  git(['merge', '--abort'])

  git(['switch', '-q', 'side'])
  git(['rebase', 'main'], true)
  assert.deepEqual(await clashIn(repo, 'a.txt'), { head: 'main', own: 'side' })
  git(['rebase', '--abort'])
  // Put on a commit no branch is at.
  git(['branch', '-f', 'main', 'main~1'])
  git(['rebase', 'main@{1}'], true)
  assert.deepEqual(await clashIn(repo, 'a.txt'), { head: git(['rev-parse', 'main@{1}']).slice(0, 7), own: 'side' })
  git(['rebase', '--abort'])

  // Deleted on one side: there are no two texts to choose from.
  git(['rm', '-q', 'a.txt'])
  git(['commit', '-q', '-m', 'Gone'])
  git(['merge', 'main@{1}'], true)
  assert.notEqual(git(['ls-files', '--unmerged']), '')
  assert.equal(await clashIn(repo, 'a.txt'), null)
})

test('a phone does not commit the markers of a stash put back', async () => {
  const { root, git, write } = repository('stash', ['a.txt'])
  write('kept aside')
  git(['stash', '-q'])
  write('newer')
  git(['commit', '-q', '-a', '-m', 'Newer'])
  git(['stash', 'pop'], true)
  const before = git(['rev-parse', 'HEAD'])
  const refused = await commitEverything(root, 'From a phone', ['a.txt'])
  assert.ok(!refused.ok && /conflict markers/.test(refused.error), JSON.stringify(refused))
  assert.equal(git(['rev-parse', 'HEAD']), before)
  assert.notEqual(git(['ls-files', '--unmerged']), '', 'and nothing was staged')
  write('both')
  const done = await commitEverything(root, 'From a phone', ['a.txt'])
  assert.ok(done.ok, JSON.stringify(done))
})

test('markers that were meant and are committed hold nothing up afterwards', async () => {
  const { root, git, write } = repository('committed', ['a.txt', 'b.txt'])
  git(['merge', 'side'], true)
  write('both', ['b.txt'])
  git(['add', '.'])
  assert.equal(await continueGitOperation(root, 'merge', (await gitOperation(root))!.token, true), 'ok')
  // Git still lists a.txt as one that clashed: another file is committed from a phone all the same,
  write('newer', ['b.txt'])
  const other = await commitEverything(root, 'Another file', ['b.txt'])
  assert.ok(other.ok, `${JSON.stringify(other)}\n${git(['status', '--porcelain'])}\n${git(['diff', '--cached', '--raw'])}`)
  // and so is that file itself, when it is changed again.
  writeFileSync(join(root, 'a.txt'), readFileSync(join(root, 'a.txt'), 'utf8') + 'more\n')
  const again = await commitEverything(root, 'The file again', ['a.txt'])
  assert.ok(again.ok, JSON.stringify(again))
  assert.equal(git(['status', '--porcelain']), '')
})

test('a commit from a phone that git holds up says why in its words', async () => {
  const { root, git, write } = repository('held', ['a.txt'])
  write('newer')
  writeFileSync(join(root, '.git', 'index.lock'), '')
  const held = await commitEverything(root, 'From a phone', ['a.txt'])
  assert.ok(!held.ok && held.error === 'Git could not stage the changes.' && /index\.lock/.test(held.detail ?? ''), JSON.stringify(held))
  assert.equal(git(['log', '-1', '--format=%s']).trim(), 'Main')
})

test('markers staged in a terminal are not committed from a phone', async () => {
  const { root, git, write } = repository('staged-stash', ['a.txt'])
  write('kept aside')
  git(['stash', '-q'])
  write('newer')
  git(['commit', '-q', '-a', '-m', 'Newer'])
  git(['stash', 'pop'], true)
  git(['add', 'a.txt'])
  const refused = await commitEverything(root, 'From a phone', ['a.txt'])
  assert.ok(!refused.ok && /conflict markers/.test(refused.error), JSON.stringify(refused))
})
