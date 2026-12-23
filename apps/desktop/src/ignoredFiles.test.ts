// What git ignores in a worktree is told of when it is nowhere else, and only then. With real git, in a temporary folder.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { inTrustedFolders, loadAsBuilt } from './mainImports.ts'

inTrustedFolders()
loadAsBuilt()
const { worktreeState } = await import('./main/worktrees.ts')
const { ignoredOnlyHere } = await import('./main/ignoredFiles.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-ignored-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const root = join(base, 'app')
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
const put = (folder: string, file: string, text = 'x') => {
  mkdirSync(dirname(join(folder, file)), { recursive: true })
  writeFileSync(join(folder, file), text)
}
mkdirSync(root)
git('init', '-q', '-b', 'main')
put(root, '.gitignore', ['.claude/', '.env', 'notes/', 'data/', 'node_modules/', 'dist/', 'bin/', 'Library/', '*.log', 'linked'].join('\n'))
put(root, 'src/App/App.csproj')
put(root, 'game/ProjectSettings/version.txt')
git('add', '.')
git('commit', '-qm', 'first')

let made = 0
const worktree = () => {
  const branch = `w${++made}`
  const path = join(root, '.claude', 'worktrees', branch)
  git('worktree', 'add', '-q', '-b', branch, path)
  return { path, ignored: async () => (await worktreeState(root, path, branch)).ignored.sort() }
}

test('a note in a folder the repository has too is told of, however deep; the same files are not', async () => {
  const w = worktree()
  put(root, 'notes/a/one.md')
  put(w.path, 'notes/a/one.md')
  assert.deepEqual(await w.ignored(), [])
  put(w.path, 'notes/a/two.md')
  assert.deepEqual(await w.ignored(), ['notes/'])
})

test('a file with other content is told of, by itself or in a folder', async () => {
  const w = worktree()
  put(root, '.env', 'A=1')
  put(w.path, '.env', 'A=2')
  put(root, 'data/rows.csv', '1')
  put(w.path, 'data/rows.csv', '2')
  assert.deepEqual(await w.ignored(), ['.env', 'data/'])
})

test('what can be made again is not told of, also where only the worktree has it', async () => {
  const w = worktree()
  for (const file of ['node_modules/a/index.js', 'src/dist/app.js', 'run.log', 'src/App/bin/App.dll', 'game/Library/cache']) put(w.path, file)
  // Nor inside a folder that is looked through.
  put(w.path, 'data/node_modules/b.js')
  put(w.path, 'data/rows.csv', '1')
  assert.deepEqual(await w.ignored(), [])
  // Next to nothing that makes them, folders of these names are anybody's.
  put(w.path, 'tools/bin/mine.sh')
  put(w.path, 'Library/book.md')
  assert.deepEqual(await w.ignored(), ['Library/', 'tools/'].sort())
})

test('a file in a folder with tracked files, or in a submodule, is told of whatever the folder is called', async () => {
  const library = join(base, 'library')
  put(library, '.gitignore', '.env\nnode_modules/\n')
  const inLibrary = (...args: string[]) => git('-C', library, ...args)
  inLibrary('init', '-q', '-b', 'main')
  inLibrary('add', '.')
  inLibrary('commit', '-qm', 'first')
  git('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', library, 'vendor/lib')
  put(root, 'build/icon.svg')
  put(root, 'build/.gitignore', '*.p12\n')
  git('add', '.')
  git('commit', '-qm', 'a build folder and a submodule')
  const w = worktree()
  git('-C', w.path, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'update', '--init')
  assert.deepEqual(await w.ignored(), [])
  put(w.path, 'build/signing.p12')
  put(w.path, 'build/run.log')
  put(w.path, 'vendor/lib/.env', 'A=1')
  put(w.path, 'vendor/lib/node_modules/a/index.js')
  assert.deepEqual(await w.ignored(), ['build/signing.p12', 'vendor/lib/.env'])
  // Packages are never a person's own, though Git names a file among them.
  assert.deepEqual(await ignoredOnlyHere(root, w.path, ['tool/node_modules/a/own.js']), [])
})

test('an empty folder and a worktree in an ignored folder are not told of here', async () => {
  const w = worktree()
  mkdirSync(join(w.path, 'notes'))
  git('worktree', 'add', '-q', '-b', 'nested', join(w.path, '.claude', 'worktrees', 'nested'))
  assert.deepEqual(await w.ignored(), [])
  put(w.path, '.claude/memo.md')
  assert.deepEqual(await w.ignored(), ['.claude/'])
})

test('links are not told of, and one that leads here is no copy', async () => {
  const w = worktree()
  put(base, 'elsewhere/file.txt')
  symlinkSync(join(base, 'elsewhere'), join(w.path, 'linked'), 'junction')
  assert.deepEqual(await w.ignored(), [])
  // The repository has the file, but by a link to the one in the worktree.
  put(w.path, 'shared/file.txt', 'only here')
  symlinkSync(join(w.path, 'shared'), join(root, 'shared'), 'junction')
  assert.deepEqual(await ignoredOnlyHere(root, w.path, ['shared/']), ['shared/'])
})

test('what could not be looked at to the end is told of', async () => {
  const w = worktree()
  put(root, 'notes/b.md')
  put(w.path, 'notes/b.md')
  const most = { entries: 100, bytes: 100, ms: 5_000 }
  assert.deepEqual(await ignoredOnlyHere(root, w.path, ['notes/'], [], most), [])
  assert.deepEqual(await ignoredOnlyHere(root, w.path, ['notes/'], [], { ...most, entries: 1 }), ['notes/'])
  assert.deepEqual(await ignoredOnlyHere(root, w.path, ['notes/'], [], { ...most, bytes: 1 }), ['notes/'])
})
