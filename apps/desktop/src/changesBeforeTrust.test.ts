// The changes of a folder not trusted yet are read without the filters its repository's own settings define. With real git, in a temporary folder.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-filters-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const slashes = (path: string) => path.split('\\').join('/')
const marks = join(base, 'marks')
mkdirSync(marks)
const marked = (name: string) => `echo ran >> '${slashes(marks)}/${name}'; cat`
// The person's own settings, and no agent's records.
process.env.GIT_CONFIG_GLOBAL = join(base, 'global')
process.env.GIT_CONFIG_NOSYSTEM = '1'
process.env.CLAUDE_CONFIG_DIR = base
process.env.CODEX_HOME = base
delete process.env.OYAKATA_TRUST_ALL_FOLDERS
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
writeFileSync(process.env.GIT_CONFIG_GLOBAL, '')
for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['protocol.file.allow', 'always'], ['init.defaultBranch', 'main'], ['core.autocrlf', 'false'], ['filter.mine.clean', marked('mine')]] as const) git(base, 'config', '--global', key, value)

loadAsBuilt()
const { abortGitOperation, branchChanges, changeDiff, continueGitOperation, gitIn, repoOf, setSessionFolders } = await import('./main/changes.ts')
const { noteTrustSettings, TRUST_FIRST } = await import('./main/folderTrust.ts')
const { ownFiltersBeforeTrust } = await import('./main/repoFilters.ts')
const { git: appGit, worktreeHasChanges } = await import('./main/worktrees.ts')
const trust = (...folders: string[]) => noteTrustSettings({ commands: {}, trustedFolders: folders })

const inner = join(base, 'inner')
git(base, 'init', '-q', inner)
writeFileSync(join(inner, 'in.txt'), 'one\n')
writeFileSync(join(inner, '.gitattributes'), '*.txt filter=inner\n')
git(inner, 'add', '.')
git(inner, 'commit', '-qm', 'first')

const NAMES = ['plain.txt', 'equals.txt', 'included.txt', 'process.txt', 'mine.txt']
let made = 0
/** A repository with a file for each way to define a filter, all changed on disk to the same size. */
const repository = (submoduleFilter = false) => {
  const root = join(base, `app${++made}`)
  git(base, 'init', '-q', root)
  writeFileSync(join(root, '.gitattributes'), 'plain.txt filter=plain\nequals.txt filter=a=b\nincluded.txt filter=included\nprocess.txt filter=long\nmine.txt filter=mine\n')
  for (const name of NAMES) writeFileSync(join(root, name), 'one\n')
  git(root, 'add', '.')
  git(root, 'submodule', '--quiet', 'add', slashes(inner), 'sub')
  git(root, 'commit', '-qm', 'first')
  git(root, 'config', 'filter.plain.clean', marked('plain'))
  git(root, 'config', 'filter.plain.required', 'true')
  git(root, 'config', 'filter.a=b.clean', marked('equals'))
  // Speaks as a filter that stays does, and takes no file: an older git fails the whole read when one ends without a word.
  git(root, 'config', 'filter.long.process', `echo ran >> '${slashes(marks)}/process'; printf '0016git-filter-server\\n000eversion=2\\n00000000'; cat > /dev/null`)
  git(root, 'config', 'include.path', slashes(join(base, 'included.config')))
  if (submoduleFilter) git(join(root, 'sub'), 'config', 'filter.inner.clean', marked('submodule'))
  for (const name of NAMES) writeFileSync(join(root, name), 'two\n')
  writeFileSync(join(root, 'sub', 'in.txt'), 'two\n')
  rmSync(marks, { recursive: true })
  mkdirSync(marks)
  return root
}
git(base, 'config', '-f', join(base, 'included.config'), 'filter.included.clean', marked('included'))
const ran = () => readdirSync(marks).sort()
const clear = () => { rmSync(marks, { recursive: true }); mkdirSync(marks) }
beforeEach(() => { setSessionFolders([]); trust() })

test('before the folder is trusted its changes are listed, with none of its own filters run', async () => {
  const root = repository()
  setSessionFolders([root])
  const changes = await branchChanges(root)
  assert.ok(!changes.unread && !changes.untrusted)
  assert.deepEqual(changes.uncommitted.map((f) => f.path).sort(), [...NAMES, 'sub'].sort())
  assert.ok(await changeDiff(root, 'uncommitted', 'plain.txt'))
  const status = await gitIn((await repoOf(root))!, ['status', '--porcelain'])
  assert.match(status.out, / M plain\.txt/)
  assert.match((await appGit(root, ['status', '--porcelain', '--ignore-submodules=none'])).out, / M equals\.txt/)
  assert.ok((await appGit(root, ['hash-object', '--', 'plain.txt', 'equals.txt'])).ok)
  assert.ok((await appGit(root, ['blame', '--porcelain', '--', 'plain.txt'])).ok)
  assert.deepEqual(ran(), ['mine'])
})

test('a submodule with a filter of its own is left out, and the list says so', async () => {
  const root = repository(true)
  setSessionFolders([root])
  const changes = await branchChanges(root)
  assert.ok(changes.untrusted && !changes.unread)
  assert.deepEqual(changes.uncommitted.map((f) => f.path).sort(), [...NAMES].sort())
  // A look that has to see all of it is not given a part of it.
  const all = await appGit(root, ['status', '--porcelain', '--ignore-submodules=none'])
  assert.deepEqual([all.ok, all.err], [false, TRUST_FIRST])
  assert.deepEqual(ran(), ['mine'])
  trust(root)
  assert.ok((await branchChanges(root)).uncommitted.some((f) => f.path === 'sub'))
  assert.ok(ran().includes('submodule'))
})

test('a worktree is read as its repository is trusted, with the settings of its own', async () => {
  const root = repository()
  const tree = join(base, `tree${made}`)
  git(root, 'config', 'extensions.worktreeConfig', 'true')
  git(root, '-c', 'filter.plain.required=false', '-c', 'filter.long.process=', 'worktree', 'add', '-q', '--detach', tree)
  writeFileSync(join(tree, '.gitattributes'), 'plain.txt filter=tree\n')
  git(tree, 'config', '--worktree', 'filter.tree.clean', marked('tree'))
  writeFileSync(join(tree, 'plain.txt'), 'two\n')
  setSessionFolders([tree])
  clear()
  assert.ok((await branchChanges(tree)).uncommitted.some((f) => f.path === 'plain.txt'))
  assert.equal(await worktreeHasChanges(root, tree), true)
  assert.deepEqual(ran(), [])
  // Git looks at the files there itself before it deletes one, and keeps it for its changes.
  assert.equal((await appGit(root, ['worktree', 'remove', tree])).ok, false)
  assert.deepEqual(ran(), [])
  trust(root)
  await branchChanges(tree)
  assert.ok(ran().includes('tree'))
})

test('a repository that extends Git LFS is read without the filters of the person either', async () => {
  const root = repository()
  setSessionFolders([root])
  git(root, 'config', 'lfs.extension.extra.clean', 'extra')
  clear()
  assert.ok((await branchChanges(root)).uncommitted.some((f) => f.path === 'mine.txt'))
  assert.deepEqual(ran(), [])
  trust(root)
  await branchChanges(root)
  assert.ok(ran().includes('mine'))
})

test('whether something would be written through a filter left out is told', async () => {
  const plain = join(base, 'plain')
  git(base, 'init', '-q', plain)
  assert.equal(await ownFiltersBeforeTrust(plain), false)
  const root = repository()
  assert.equal(await ownFiltersBeforeTrust(root), true)
  trust(root)
  assert.equal(await ownFiltersBeforeTrust(root), false)
})

test('a merge is not carried on or given up through them either', async () => {
  const root = repository()
  setSessionFolders([root])
  clear()
  assert.deepEqual(await continueGitOperation(root, 'merge', 'any'), { trust: root })
  assert.equal(await abortGitOperation(root, 'merge', 'any'), 'filtered')
  assert.deepEqual(ran(), [])
  trust(root)
  assert.equal(await abortGitOperation(root, 'merge', 'any'), 'stale')
})

test('a submodule that moved is shown as its two commits', async () => {
  const root = repository()
  setSessionFolders([root])
  const sub = join(root, 'sub')
  const before = git(sub, 'rev-parse', 'HEAD')
  git(sub, 'commit', '-qam', 'second')
  git(root, 'config', 'diff.submodule', 'diff')
  const lines = (await changeDiff(root, 'uncommitted', 'sub'))?.lines.map((line) => line.text)
  assert.deepEqual(lines, [`Subproject commit ${before}`, `Subproject commit ${git(sub, 'rev-parse', 'HEAD')}`])
})

test('once it is trusted, or a folder in it, they are read as git reads them', async () => {
  for (const inside of ['', 'folder']) {
    const root = repository()
    mkdirSync(join(root, 'folder'))
    setSessionFolders([root])
    trust(join(root, inside))
    await branchChanges(root)
    const all = ran()
    for (const name of ['plain', 'equals', 'included', 'mine']) assert.ok(all.includes(name), `${name}: ${all}`)
  }
})

test('only trust counts in what Codex has on record, not a refusal', async () => {
  const root = repository()
  setSessionFolders([root])
  const record = join(base, 'config.toml')
  for (const [level, read] of [['untrusted', false], ['trusted', true]] as const) {
    clear()
    writeFileSync(record, `[projects.'${root}']\ntrust_level = "${level}"\n`)
    await branchChanges(root)
    assert.equal(ran().includes('plain'), read, level)
  }
  rmSync(record)
})

test('trust in another repository inside the folder is not trust in the folder', async () => {
  const root = repository()
  const other = join(root, 'other')
  git(base, 'init', '-q', other)
  setSessionFolders([root])
  trust(other)
  await branchChanges(root)
  assert.deepEqual(ran(), ['mine'])
})

test('trusting it counts at once, and so does taking the trust back', async () => {
  const root = repository()
  setSessionFolders([root])
  await branchChanges(root)
  assert.deepEqual(ran(), ['mine'])
  trust(root)
  await branchChanges(root)
  assert.ok(ran().includes('plain'))
  trust()
  clear()
  await branchChanges(root)
  assert.deepEqual(ran(), ['mine'])
})
