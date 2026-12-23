// A new worktree comes with the submodules the main folder uses, or says which it is without. With real git, in a temporary folder.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { inTrustedFolders, loadAsBuilt } from './mainImports.ts'

// Git takes a submodule from a folder only when told to; the app never tells it.
Object.assign(process.env, { GIT_CONFIG_COUNT: '4', GIT_CONFIG_KEY_0: 'protocol.file.allow', GIT_CONFIG_VALUE_0: 'always', GIT_CONFIG_KEY_1: 'user.name', GIT_CONFIG_VALUE_1: 'Test', GIT_CONFIG_KEY_2: 'user.email', GIT_CONFIG_VALUE_2: 'test@example.com', GIT_CONFIG_KEY_3: 'core.autocrlf', GIT_CONFIG_VALUE_3: 'false' })
inTrustedFolders()
loadAsBuilt()
const { createWorktree, createWorktrees, makeWorktreeAgain, removeWorktree, worktreeState } = await import('./main/worktrees.ts')
const { fillSubmodules } = await import('./main/worktreeSubmodules.ts')
const { BASE_FETCH_MS, START_WAIT_MS, SUBMODULES_MS } = await import('./shared/worktreeWaits.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-fill-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const address = (path: string) => `file://${process.platform === 'win32' ? '/' : ''}${path.replaceAll('\\', '/')}`
const commit = (path: string, message: string) => {
  git(path, 'add', '.')
  git(path, 'commit', '-qm', message)
}
const repository = (name: string): string => {
  const path = join(base, name)
  mkdirSync(path)
  git(path, 'init', '-q', '-b', 'main')
  writeFileSync(join(path, 'file.txt'), `${name}\n`)
  commit(path, 'first')
  return path
}
const add = (to: string, from: string, at: string) => git(to, 'submodule', '--quiet', 'add', address(from), at)

// An app with a library that has another in it, a tool, and one the main folder does not use. Making
// it is most of the time these take, so all the tests are on this one, the last taking its remotes away.
const [inner, library, tool, unused] = ['inner', 'library', 'tool', 'unused'].map(repository) as [string, string, string, string]
add(library, inner, 'deep')
commit(library, 'with inner')
const root = repository('app')
add(root, library, 'libs/one')
add(root, tool, 'my tool')
add(root, unused, 'unused')
git(root, 'submodule', '--quiet', 'update', '--init', '--recursive')
commit(root, 'with libraries')
git(root, 'submodule', '--quiet', 'deinit', '-f', 'unused')

const make = async (root: string, options = {}) => {
  const made = await createWorktree(root, options)
  assert.ok(made.ok, made.ok ? '' : made.error)
  return made
}

test('a new worktree has the submodules the main folder uses, those in them too, and can be taken away', async () => {
  const settings = readFileSync(join(root, '.git', 'config'), 'utf8')
  const made = await make(root)
  assert.equal(made.emptySubmodules, undefined)
  assert.equal(readFileSync(join(made.path, 'libs', 'one', 'deep', 'file.txt'), 'utf8').trim(), 'inner')
  assert.equal(readFileSync(join(made.path, 'my tool', 'file.txt'), 'utf8').trim(), 'tool')
  assert.deepEqual(readdirSync(join(made.path, 'unused')), [])
  assert.equal(git(made.path, 'status', '--porcelain'), '')
  assert.equal(readFileSync(join(root, '.git', 'config'), 'utf8'), settings)
  // Its own: nothing is borrowed any more, and it follows the library's address.
  const own = git(join(made.path, 'libs', 'one'), 'rev-parse', '--absolute-git-dir')
  assert.ok(!existsSync(join(own, 'objects', 'info', 'alternates')))
  assert.equal(git(join(made.path, 'libs', 'one'), 'remote', 'get-url', 'origin'), address(library))
  assert.deepEqual(await worktreeState(root, made.path, made.branch), { changes: [], ignored: [], unmerged: false })
  assert.deepEqual(await removeWorktree(root, made.path, made.branch), { ok: true, branch: 'deleted' })

  // The same on a branch there already, and when it is made again.
  git(root, 'branch', 'there')
  const again = await make(root, { branch: 'there' })
  assert.ok(existsSync(join(again.path, 'libs', 'one', 'deep', 'file.txt')))
  git(root, 'worktree', 'remove', '--force', again.path)
  assert.deepEqual(await makeWorktreeAgain(root, again.path, 'there'), { ok: true })
  assert.ok(existsSync(join(again.path, 'libs', 'one', 'deep', 'file.txt')))
})

test('one out of time is left empty', async () => {
  const path = join(base, 'late')
  git(root, 'worktree', 'add', '-q', '-b', 'late', path)
  const empty = await fillSubmodules(root, path, Date.now() + 1)
  assert.deepEqual(empty, [{ path: 'libs/one', reason: 'It took too long.' }, { path: 'my tool', reason: 'It took too long.' }])
  assert.deepEqual(readdirSync(join(path, 'my tool')), [])
  assert.equal(git(path, 'status', '--porcelain'), '')
})

test('the repositories of a project have one time limit together', async () => {
  const both = await createWorktrees(repository('web'), [root], {}, undefined, Date.now())
  assert.ok(both.ok)
  assert.deepEqual(both.emptySubmodules, [{ path: 'app/libs/one', reason: 'It took too long.' }, { path: 'app/my tool', reason: 'It took too long.' }])
})

test('a session is made before those who asked for it stop waiting', () => {
  // With servers that do not answer: the submodules' until their end, then two more repositories' branches.
  assert.ok(SUBMODULES_MS + 2 * BASE_FETCH_MS < START_WAIT_MS)
  // The session host's own wait, in a program of its own.
  const host = /CLI_ANSWER_MS = ([\d_]+)/.exec(readFileSync(new URL('./host/index.ts', import.meta.url), 'utf8'))
  assert.ok(START_WAIT_MS < Number(host![1]!.replaceAll('_', '')))
})

test('an address a branch brings is not used', async () => {
  const other = repository('other')
  // On a branch: the library from elsewhere, one in it from elsewhere, and one more.
  git(root, 'checkout', '-qb', 'theirs')
  git(root, 'config', '-f', '.gitmodules', 'submodule.libs/one.url', address(other))
  add(root, other, 'more')
  commit(root, 'theirs')
  git(root, 'checkout', '-q', 'main')
  git(root, 'config', '--remove-section', 'submodule.more')
  git(library, 'config', '-f', '.gitmodules', 'submodule.deep.url', address(other))
  commit(library, 'elsewhere')
  git(join(root, 'libs', 'one'), 'pull', '-q')
  commit(root, 'newer library')
  const theirs = await make(root, { branch: 'theirs' })
  assert.equal(theirs.emptySubmodules, undefined)
  assert.equal(git(join(theirs.path, 'libs', 'one'), 'remote', 'get-url', 'origin'), address(library))
  assert.deepEqual(readdirSync(join(theirs.path, 'more')), [])
  const newer = await make(root)
  assert.equal(git(join(newer.path, 'libs', 'one', 'deep'), 'remote', 'get-url', 'origin'), address(inner))
})

test('a shallow copy is not borrowed from', async () => {
  await rm(join(root, 'my tool'), { recursive: true, force: true })
  await rm(join(root, '.git', 'modules', 'my tool'), { recursive: true, force: true })
  writeFileSync(join(tool, 'file.txt'), 'second\n')
  commit(tool, 'second')
  git(root, 'submodule', '--quiet', 'update', '--init', '--remote', '--depth', '1', '--', 'my tool')
  commit(root, 'newer tool')
  assert.ok(existsSync(join(root, '.git', 'modules', 'my tool', 'shallow')))
  const made = await make(root)
  assert.equal(made.emptySubmodules, undefined)
  assert.equal(readFileSync(join(made.path, 'my tool', 'file.txt'), 'utf8').trim(), 'second')
})

test('a commit only the main folder has leaves nothing half made', async () => {
  writeFileSync(join(root, 'my tool', 'file.txt'), 'not pushed\n')
  commit(join(root, 'my tool'), 'not pushed')
  commit(root, 'uses it')
  const made = await make(root)
  assert.deepEqual(made.emptySubmodules?.map((s) => s.path), ['my tool'])
  assert.deepEqual(readdirSync(join(made.path, 'my tool')), [])
  assert.equal(git(made.path, 'status', '--porcelain'), '')
})

test('one that cannot be fetched is left empty with why, and the rest is there', async () => {
  renameSync(tool, `${tool}-gone`)
  renameSync(inner, `${inner}-gone`)
  const made = await make(root)
  assert.deepEqual(made.emptySubmodules?.map((s) => s.path), ['libs/one/deep', 'my tool'])
  for (const { reason } of made.emptySubmodules!) assert.match(reason, /does not (appear to be a git repository|exist)/)
  assert.ok(existsSync(join(made.path, 'libs', 'one', 'file.txt')))
  assert.deepEqual(readdirSync(join(made.path, 'my tool')), [])
  assert.equal(git(made.path, 'status', '--porcelain'), '')

  // Of another repository of the project's: named after it.
  const main = repository('front')
  const both = await createWorktrees(main, [root])
  assert.ok(both.ok)
  assert.deepEqual(both.emptySubmodules?.map((s) => s.path), ['app/libs/one/deep', 'app/my tool'])
})
