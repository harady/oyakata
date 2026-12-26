// A push from a phone: only what the person was shown goes, to a folder made for the test.

import { strict as assert } from 'node:assert'
import { mkdtempSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { spawnSyncHidden } from './shared/hiddenChild.ts'

loadAsBuilt({
  './appState': 'export const savedSettings = () => ({}); export const sessionById = () => undefined',
  './pullRequests': 'export const createGitHubPullRequest = 0, createGitHubRepository = 0, prepareGitHubPullRequest = 0, repositoryOwner = 0',
  './draftAgent': 'export const askAgentOnce = 0, DRAFT_AGENTS = [], isDraftAgent = () => false',
})
const { setSessionFolders } = await import('./main/changes.ts')
const { noteTrustSettings } = await import('./main/folderTrust.ts')
const { commitStamp } = await import('./main/phoneStamp.ts')
const { phoneCommit } = await import('./main/phoneCommit.ts')
const { phonePush, phonePushArrived, phoneUnsent, pushFromPhone } = await import('./main/phonePush.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-phone-push-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5 }))
const trust = (...folders: string[]) => noteTrustSettings({ commands: {}, trustedFolders: folders })
trust(base)

const run = (args: string[], cwd: string) => {
  const done = spawnSyncHidden('git', args, { cwd, encoding: 'utf8' })
  assert.equal(done.status, 0, args.join(' ') + String(done.stderr))
  return String(done.stdout).trim()
}

/** A checkout on `feature/next`, two commits ahead of its origin, a bare folder beside it. */
function repository(name: string, origin = true) {
  const root = join(base, name)
  const bare = join(base, `${name}-origin`)
  run(['init', '-q', '-b', 'main', name], base)
  const git = (...args: string[]) => run(args, root)
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['core.autocrlf', 'false']] as const) git('config', key, value)
  const commit = (file: string, subject: string) => {
    writeFileSync(join(root, file), `${subject}\n`)
    git('add', '--', file)
    git('commit', '-q', '-m', subject)
  }
  commit('a.txt', 'Start')
  if (origin) {
    run(['init', '-q', '--bare', '-b', 'main', bare], base)
    git('remote', 'add', 'origin', bare)
    git('push', '-q', 'origin', 'main')
  }
  git('switch', '-q', '-c', 'feature/next')
  commit('b.txt', 'Second')
  commit('c.txt', 'Third')
  setSessionFolders([root])
  const there = (branch = 'feature/next') => String(spawnSyncHidden('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: bare, encoding: 'utf8' }).stdout).trim()
  return { root, bare, git, commit, there }
}

test('with no checkout of it here, a folder has nothing to push', async () => {
  const { root } = repository('elsewhere')
  const stamp = (await shown(root))!.stamp
  setSessionFolders([base])
  for (const folder of ['ssh://box/work/app', join(base, 'gone'), base, undefined]) {
    assert.equal(await phonePush(folder), null)
    assert.deepEqual(await pushFromPhone(folder, stamp), { ok: false, why: 'changed' }, String(folder))
  }
})

test('a folder not trusted yet shows what would go, and is answered for on the computer', async () => {
  const { root, git, there } = repository('asked')
  trust()
  try {
    const push = await shown(root)
    assert.equal(push?.commits.length, 2)
    assert.deepEqual(await pushFromPhone(root, push!.stamp), { ok: false, why: 'untrusted' })
    assert.equal(there(), '')
    writeFileSync(join(root, 'd.txt'), 'new\n')
    const stamp = await commitStamp(root, [{ path: 'd.txt', status: 'untracked', added: 1, removed: 0 }] as never, false)
    const commit = await phoneCommit(root, stamp!, 'From the phone')
    assert.ok(!commit.ok && commit.why === 'git' && /On your computer/.test(commit.error ?? ''), JSON.stringify(commit))
    assert.equal(git('log', '-1', '--format=%s'), 'Third')
    trust(root)
    assert.deepEqual(await pushFromPhone(root, push!.stamp), { ok: true })
    assert.equal(there(), git('rev-parse', 'HEAD'))
  } finally {
    trust(base)
  }
})

/** What there is to push; a test of there being nothing asks phonePush. */
async function shown(root: string) {
  const push = await phonePush(root)
  assert.ok(push !== 'none')
  return push
}

test('what would go is listed first, and pressing sends just that', async () => {
  const { root, git, there } = repository('sent')
  git('tag', 'v1')
  assert.deepEqual(await phoneUnsent(root), { unsent: 2 })
  const push = await shown(root)
  assert.deepEqual(push?.commits.map((c) => c.subject), ['Third', 'Second'])
  assert.equal(push?.branch, 'feature/next')
  assert.equal(push?.to, 'sent-origin', 'a folder is named, not where it is')
  assert.equal(push?.isDefault, false)
  assert.equal(push?.why, undefined)
  assert.equal(there(), '', 'looking sends nothing')
  assert.deepEqual(await pushFromPhone(root, push!.stamp), { ok: true })
  assert.equal(there(), git('rev-parse', 'HEAD'))
  assert.equal(git('ls-remote', '--tags', 'origin'), '')
  assert.deepEqual(await phoneUnsent(root), { unsent: 0 })
  assert.equal(await phonePush(root), 'none')
  assert.deepEqual(await pushFromPhone(root, push!.stamp), { ok: true }, 'pressed again after its answer was lost: it is there')
})

test('a commit made, or a branch switched, after it was shown sends nothing', async () => {
  const { root, git, commit, there } = repository('moved')
  const push = await shown(root)
  commit('d.txt', 'Fourth')
  assert.deepEqual(await pushFromPhone(root, push!.stamp), { ok: false, why: 'changed' })
  const again = await shown(root)
  assert.notEqual(again!.stamp, push!.stamp)
  git('switch', '-q', '-c', 'other')
  assert.deepEqual(await pushFromPhone(root, again!.stamp), { ok: false, why: 'changed' })
  assert.equal(there(), '')
  assert.equal(there('other'), '')
})

test('an origin with other commits is never overwritten, known of or not', async () => {
  const { root, git, there } = repository('apart')
  git('push', '-q', 'origin', 'feature/next')
  git('commit', '-q', '--amend', '-m', 'Third, again')
  const known = await shown(root)
  assert.equal(known?.why, 'diverged')
  assert.deepEqual(await pushFromPhone(root, known!.stamp), { ok: false, why: 'diverged' })
  // Not known here yet: Git refuses it, and it is said the same way.
  const tip = there()
  git('update-ref', '-d', 'refs/remotes/origin/feature/next')
  const unknown = await shown(root)
  assert.equal(unknown?.why, undefined)
  assert.deepEqual(await pushFromPhone(root, unknown!.stamp), { ok: false, why: 'diverged' })
  assert.equal(there(), tip)
})

test('a file that looks like a secret in any of the commits keeps them here, one taken out again too', async () => {
  const { root, git, commit, there } = repository('secret')
  commit('.env', 'Settings')
  git('rm', '-q', '.env')
  git('commit', '-q', '-m', 'Take it out')
  const push = await shown(root)
  assert.equal(push?.why, 'secret')
  assert.deepEqual(await pushFromPhone(root, push!.stamp), { ok: false, why: 'secret' })
  assert.equal(there(), '')
})

test('a merge of what origin has already is not held for the files that came with it', async () => {
  const { root, git, commit } = repository('merged')
  git('switch', '-q', 'main')
  commit('.env', 'Settings')
  git('push', '-q', 'origin', 'main')
  git('switch', '-q', 'feature/next')
  git('merge', '-q', '--no-edit', 'main')
  assert.equal((await shown(root))?.why, undefined)
})

test('the default branch says it is, and goes', async () => {
  const { root, git, commit, there } = repository('default')
  git('switch', '-q', 'main')
  commit('d.txt', 'Straight in')
  const push = await shown(root)
  assert.equal(push?.isDefault, true)
  assert.deepEqual(await pushFromPhone(root, push!.stamp), { ok: true })
  assert.equal(there('main'), git('rev-parse', 'HEAD'))
})

test('after a lost answer, origin says whether it arrived, though the branch has moved on', async () => {
  const { root, bare, commit } = repository('lost')
  const push = await shown(root)
  assert.equal(await phonePushArrived(root, push!.stamp), 'missing')
  assert.deepEqual(await pushFromPhone(root, push!.stamp), { ok: true })
  assert.equal(await phonePushArrived(root, push!.stamp), 'there')
  commit('d.txt', 'Fourth')
  assert.equal(await phonePushArrived(root, push!.stamp), 'there')
  assert.equal(await phonePushArrived(root, '0'.repeat(20)), 'unknown')
  renameSync(bare, `${bare}-away`)
  assert.equal(await phonePushArrived(root, push!.stamp), 'unknown', 'origin does not answer')
  assert.deepEqual(await pushFromPhone(root, (await shown(root))!.stamp), { ok: false, why: 'git' })
})

test('two presses at once send once', async () => {
  const { root } = repository('twice')
  const { stamp } = (await shown(root))!
  const answers = await Promise.all([pushFromPhone(root, stamp), pushFromPhone(root, stamp)])
  assert.equal(answers.filter((a) => a.ok).length, 1)
  assert.deepEqual(answers.find((a) => !a.ok), { ok: false, why: 'busy' })
})

test('with no origin there is nothing to press, and it says why', async () => {
  const { root } = repository('alone', false)
  assert.deepEqual(await phoneUnsent(root), { noOrigin: true })
  assert.equal(await phonePush(root), null)
})
