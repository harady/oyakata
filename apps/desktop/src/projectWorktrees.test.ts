// A worktree of one name in each repository of a project: all of them, or none. With real git, in a temporary folder.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { createWorktrees, madeFrom } = await import('./main/worktrees.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-project-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
const repository = (path: string, commit = true): string => {
  mkdirSync(join(path, 'src'), { recursive: true })
  git(path, 'init', '-q', '-b', 'main')
  writeFileSync(join(path, 'src', 'file.txt'), 'one\n')
  if (commit) {
    git(path, 'add', '.')
    git(path, 'commit', '-qm', 'first')
  }
  return path
}
const branches = (root: string) => git(root, 'branch', '--format=%(refname:short)').trim().split(/\r?\n/)

test('each repository of the project gets one, of one name; other folders are left where they are', async () => {
  const [web, api] = ['web', 'my api'].map((n) => repository(join(base, 'one', n))) as [string, string]
  const empty = repository(join(base, 'one', 'empty'), false)
  const docs = join(base, 'one', 'docs')
  mkdirSync(docs)
  const made = await createWorktrees(web, [join(api, 'src'), api, docs, empty, join(web, 'src')])
  assert.ok(made.ok, JSON.stringify(made))
  const name = basename(made.path)
  assert.deepEqual(made.others, [{ root: api, path: join(api, '.claude', 'worktrees', name), branch: made.branch }])
  for (const [root, path] of [[web, made.path], [api, made.others![0]!.path]] as const) {
    assert.ok(existsSync(join(path, 'src', 'file.txt')))
    assert.deepEqual(branches(root), ['main', `worktree-${name}`])
    assert.equal(git(root, 'status', '--porcelain').trim(), '')
  }
  assert.equal(madeFrom(join(made.others![0]!.path, 'src')), join(api, 'src'))
  assert.equal(madeFrom(api), null)
})

test('a name taken in one of them is refused before any is made', async () => {
  const [web, api] = ['web', 'api'].map((n) => repository(join(base, 'two', n))) as [string, string]
  git(api, 'branch', 'worktree-login')
  const made = await createWorktrees(web, [api], { name: 'login' })
  assert.deepEqual(made, { ok: false, error: 'The name login is taken in api. Please choose another.' })
  assert.deepEqual(branches(web), ['main'])
})

test('when one cannot be made, those made before it go again, and it is named', async () => {
  const [web, docs, api] = ['web', 'docs', 'api'].map((n) => repository(join(base, 'three', n))) as [string, string, string]
  // A file where its worktrees go.
  writeFileSync(join(api, '.claude'), '')
  const made = await createWorktrees(web, [docs, api])
  assert.ok(!made.ok && made.error.startsWith('api: '), JSON.stringify(made))
  for (const root of [web, docs, api]) assert.deepEqual(branches(root), ['main'])
  for (const root of [web, docs]) assert.deepEqual(readdirSync(join(root, '.claude', 'worktrees')), [])
})

test('two repositories of one name get a folder each where the user keeps worktrees', async () => {
  const [web, one, two] = ['web', 'a/api', 'b/api'].map((n) => repository(join(base, 'four', n))) as [string, string, string]
  const folder = join(base, 'four', 'trees')
  mkdirSync(folder)
  const made = await createWorktrees(web, [one, two], { folder })
  assert.ok(made.ok, JSON.stringify(made))
  assert.deepEqual([made, ...made.others!].map((t) => dirname(t.path)), ['web', 'api', 'api-2'].map((n) => join(folder, n)))
})

test('on a branch that is there already, only the session’s own repository gets one', async () => {
  const [web, api] = ['web', 'api'].map((n) => repository(join(base, 'five', n))) as [string, string]
  git(web, 'branch', 'feature')
  const made = await createWorktrees(web, [api], { branch: 'feature' })
  assert.ok(made.ok, JSON.stringify(made))
  assert.equal(made.others, undefined)
  assert.deepEqual(branches(api), ['main'])
})
