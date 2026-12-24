// A worktree of one name in each repository of a project: all of them, or none. With real git, in a temporary folder.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { createInitialState, isFolderIn, otherProjectFolders, setRepositoryPreference } = await import('@oyakata/core')
const { worktreeMade } = await import('./renderer/src/appHooks/newWorktree.ts')
const { cleanArchivedWorktree, createWorktree, createWorktrees, madeFrom, madeWorktree, makeWorktreeAgain, removeWorktree, startMadeWorktrees, withLinks, worktreeOptionsFrom, worktreesTogether } = await import('./main/worktrees.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-project-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const madeFile = join(base, 'worktrees-made.json')
startMadeWorktrees(madeFile)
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

test('each repository of the project gets one, of one name, side by side as they are; other folders are left where they are', async () => {
  const [web, api] = ['web', 'my api'].map((n) => repository(join(base, 'one', n))) as [string, string]
  const empty = repository(join(base, 'one', 'empty'), false)
  const docs = join(base, 'one', 'docs')
  mkdirSync(docs)
  const asked = [join(api, 'src'), api, docs, empty, join(web, 'src')]
  assert.deepEqual(await worktreesTogether(web, asked, null), { base: join(base, 'one', '.worktrees'), apart: [], noTree: [docs, empty] })
  const made = await createWorktrees(web, asked)
  assert.ok(made.ok, JSON.stringify(made))
  const name = made.name!
  const container = join(base, 'one', '.worktrees', name)
  assert.equal(made.path, join(container, 'web'))
  assert.deepEqual(made.others, [{ root: api, path: join(container, 'my api'), branch: made.branch }])
  // From one, ../ finds the other, as it does from the repositories.
  assert.ok(existsSync(join(made.path, '..', 'my api', 'src', 'file.txt')))
  for (const [root, path] of [[web, made.path], [api, made.others![0]!.path]] as const) {
    assert.ok(existsSync(join(path, 'src', 'file.txt')))
    assert.deepEqual(branches(root), ['main', `worktree-${name}`])
    assert.equal(git(root, 'status', '--porcelain').trim(), '')
    assert.ok(madeWorktree(root, path, made.branch))
  }
  assert.equal(madeFrom(join(made.others![0]!.path, 'src')), join(api, 'src'))
  assert.equal(madeFrom(made.path), web)
  assert.equal(madeFrom(api), null)
})

test('opened through a link, each repository gets one all the same, and what leads into it is told', async () => {
  const [web, api] = ['web', 'api'].map((n) => repository(join(base, 'linked', n))) as [string, string]
  const docs = join(base, 'linked', 'docs')
  mkdirSync(docs)
  const link = join(base, 'link to it')
  symlinkSync(join(base, 'linked'), link, 'junction')
  // One that leads to a folder in the repository, by another name.
  const source = join(base, 'source')
  symlinkSync(join(api, 'src'), source, 'junction')
  const opened = join(link, 'web', 'src')
  const others = [join(link, 'api'), source, join(link, 'docs'), join(link, 'web')]
  assert.deepEqual(await worktreesTogether(opened, others, null), { base: join(base, 'linked', '.worktrees'), apart: [], noTree: [join(link, 'docs')] })
  const made = await createWorktrees(opened, others)
  assert.ok(made.ok, JSON.stringify(made))
  assert.equal(made.root, web)
  // In the same folder of it.
  assert.equal(made.cwd, join(made.path, 'src'))
  assert.equal(made.openedAt, opened)
  assert.deepEqual(made.links, [{ folder: join(link, 'web'), place: web }])
  assert.deepEqual(made.others, [{ root: api, path: join(dirname(made.path), 'api'), branch: made.branch, links: [{ folder: join(link, 'api'), place: api }, { folder: source, place: join(api, 'src') }] }])
  assert.deepEqual(await createWorktrees(opened, others, { name: made.name! }), { ok: false, error: `The name ${made.name} is taken. Please choose another.` })
  // Asked for by their own places, nothing is told of links.
  const plain = await createWorktrees(web, [api])
  assert.ok(plain.ok && !plain.openedAt && !plain.links && !plain.others![0]!.links)
})

test('on a branch, a pull request or alone, a folder of the same repository is still found by its link', async () => {
  const repo = repository(join(base, 'same', 'repo'))
  const api = repository(join(base, 'same', 'api'))
  for (const name of ['app', 'lib']) {
    mkdirSync(join(repo, name))
    writeFileSync(join(repo, name, 'file.txt'), 'one\n')
  }
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'second')
  git(repo, 'branch', 'feature')
  const link = join(base, 'link to same')
  symlinkSync(join(base, 'same'), link, 'junction')
  const [app, lib] = [join(link, 'repo', 'app'), join(link, 'repo', 'lib')]
  const { settings } = setRepositoryPreference(createInitialState(), app, { folders: [lib, join(link, 'api')] }, process.platform)
  const given = (made: Awaited<ReturnType<typeof createWorktrees>>) => {
    assert.ok(made.ok, JSON.stringify(made))
    assert.equal(made.others, undefined)
    return otherProjectFolders(settings, { cwd: made.cwd, worktree: worktreeMade(made) }).map((f) => (isFolderIn(f, made.path) ? f.slice(made.path.length + 1) : f))
  }
  const wanted = ['lib', join(link, 'api')]
  assert.deepEqual(given(await createWorktrees(app, [lib, join(link, 'api')], { branch: 'feature' })), wanted)
  assert.deepEqual(given(await createWorktrees(app, [lib, join(link, 'api')], { ownOnly: true })), wanted)
  // As on a pull request, whose worktree is made another way.
  assert.deepEqual(given(await withLinks(await createWorktree(app), app, [lib, join(link, 'api')])), wanted)
  assert.deepEqual(branches(api), ['main'])
  assert.deepEqual(worktreeOptionsFrom({ ownOnly: true }), { ownOnly: true })
  assert.deepEqual(worktreeOptionsFrom({ ownOnly: 'yes' }), {})
})

test('repositories that are not in one folder each get theirs where it would go alone', async () => {
  const web = repository(join(base, 'apart', 'x', 'web'))
  const api = repository(join(base, 'apart', 'api'))
  assert.deepEqual(await worktreesTogether(web, [api], null), { base: null, apart: [api], noTree: [] })
  const made = await createWorktrees(web, [api])
  assert.ok(made.ok, JSON.stringify(made))
  const name = basename(made.path)
  assert.equal(made.name, undefined)
  assert.equal(made.path, join(web, '.claude', 'worktrees', name))
  assert.deepEqual(made.others, [{ root: api, path: join(api, '.claude', 'worktrees', name), branch: made.branch }])
  // Nor one in another (a repository in the session's own).
  const inner = repository(join(base, 'apart', 'x', 'web-inner'))
  const nested = repository(join(inner, 'packages', 'api'))
  assert.equal((await worktreesTogether(inner, [nested], null)).base, null)
})

test('side by side, a name of anything in .worktrees is not used, and nothing there is read or taken away', async () => {
  const [web, api] = ['web', 'api'].map((n) => repository(join(base, 'held', n))) as [string, string]
  const trees = join(base, 'held', '.worktrees')
  mkdirSync(join(trees, 'login'), { recursive: true })
  mkdirSync(join(trees, 'theirs'))
  writeFileSync(join(trees, 'theirs', 'keep.txt'), 'kept\n')
  assert.deepEqual(await createWorktrees(web, [api], { name: 'login' }), { ok: false, error: 'The name login is taken. Please choose another.' })
  for (const root of [web, api]) assert.deepEqual(branches(root), ['main'])
  const made = await createWorktrees(web, [api], { name: 'signup' })
  assert.ok(made.ok, JSON.stringify(made))
  // Taken away, the folder of its name goes once the last of them has; the rest stays as it was.
  assert.ok((await removeWorktree(web, made.path, made.branch, { dropBranch: true })).ok)
  assert.ok(existsSync(join(trees, 'signup', 'api')))
  assert.ok((await removeWorktree(api, made.others![0]!.path, made.branch, { dropBranch: true })).ok)
  assert.deepEqual(readdirSync(trees).sort(), ['login', 'theirs'])
  assert.equal(readFileSync(join(trees, 'theirs', 'keep.txt'), 'utf8'), 'kept\n')
})

test('a file where .worktrees would be: each goes where it would alone, under the name asked for', async () => {
  const [web, api] = ['web', 'api'].map((n) => repository(join(base, 'file', n))) as [string, string]
  writeFileSync(join(base, 'file', '.worktrees'), '')
  assert.equal((await worktreesTogether(web, [api], null)).base, null)
  const made = await createWorktrees(web, [api], { name: 'login' })
  assert.ok(made.ok, JSON.stringify(made))
  assert.equal(made.path, join(web, '.claude', 'worktrees', 'login'))
  assert.equal(readFileSync(join(base, 'file', '.worktrees'), 'utf8'), '')
})

test('a folder in a repository is no place for .worktrees: each goes where it would alone', async () => {
  const outer = repository(join(base, 'inner-of'))
  const [web, api] = ['web', 'api'].map((n) => repository(join(outer, 'sub', n))) as [string, string]
  assert.equal((await worktreesTogether(web, [api], null)).base, null)
})

test('one side by side, cleaned up and made again, is taken away again with its folder', async () => {
  const [web, api] = ['web', 'api'].map((n) => repository(join(base, 'tidy', n))) as [string, string]
  for (const root of [web, api]) git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  const made = await createWorktrees(web, [api])
  assert.ok(made.ok, JSON.stringify(made))
  const container = dirname(made.path)
  const trees = [{ root: api, path: made.others![0]!.path, branch: made.branch }, { root: web, path: made.path, branch: made.branch }]
  for (const tree of trees) {
    const head = git(tree.path, 'rev-parse', 'HEAD').trim()
    assert.deepEqual(await cleanArchivedWorktree({ ...tree, savedPath: tree.path }, head, async () => true), { removed: true, branchDeleted: false })
  }
  assert.ok(!existsSync(container))
  assert.ok(existsSync(join(base, 'tidy', '.worktrees')))
  for (const tree of [...trees].reverse()) assert.deepEqual(await makeWorktreeAgain(tree.root, tree.path, tree.branch, { keepBranch: false, name: made.name!, container }), { ok: true })
  for (const tree of trees) assert.ok((await removeWorktree(tree.root, tree.path, tree.branch, { dropBranch: true })).ok)
  assert.ok(!existsSync(container))
})

test('what an earlier version reads of them is as before: each is on the list it takes away from', async () => {
  const [web, api] = ['web', 'api'].map((n) => repository(join(base, 'older', n))) as [string, string]
  const made = await createWorktrees(web, [api])
  assert.ok(made.ok, JSON.stringify(made))
  const listed = JSON.parse(readFileSync(madeFile, 'utf8')) as { root: unknown; path: unknown; branch: unknown }[]
  // As an earlier version keeps an entry: its root, path and branch, both folders full paths.
  const kept = listed.filter((m) => typeof m.root === 'string' && typeof m.path === 'string' && typeof m.branch === 'string' && isAbsolute(m.root) && isAbsolute(m.path))
  for (const tree of [made, ...made.others!]) assert.ok(kept.some((m) => m.root === tree.root && m.path === tree.path && m.branch === tree.branch), tree.path)
  // And as an earlier version takes one away: git's own, with nothing of it left.
  git(api, 'worktree', 'remove', made.others![0]!.path)
  git(web, 'worktree', 'remove', made.path)
  assert.deepEqual(readdirSync(dirname(made.path)), [])
})

test('a name taken in one of them is refused before any is made', async () => {
  const [web, api] = ['web', 'api'].map((n) => repository(join(base, 'two', n))) as [string, string]
  git(api, 'branch', 'worktree-login')
  const made = await createWorktrees(web, [api], { name: 'login' })
  assert.deepEqual(made, { ok: false, error: 'The name login is taken in api. Please choose another.' })
  assert.deepEqual(branches(web), ['main'])
})

test('when one cannot be made, those made before it go again, and it is named', async () => {
  const web = repository(join(base, 'three', 'x', 'web'))
  const [docs, api] = ['docs', 'api'].map((n) => repository(join(base, 'three', n))) as [string, string]
  // A file where its worktrees go.
  writeFileSync(join(api, '.claude'), '')
  const made = await createWorktrees(web, [docs, api])
  assert.ok(!made.ok && made.error.startsWith('api: '), JSON.stringify(made))
  for (const root of [web, docs, api]) assert.deepEqual(branches(root), ['main'])
  for (const root of [web, docs]) assert.deepEqual(readdirSync(join(root, '.claude', 'worktrees')), [])
})

test('side by side, when one cannot be made, nothing is left of any', async () => {
  const [web, docs, api] = ['web', 'docs', 'api'].map((n) => repository(join(base, 'three-beside', n))) as [string, string, string]
  // Its checkout fails: git's hook says so.
  writeFileSync(join(api, '.git', 'hooks', 'post-checkout'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  const made = await createWorktrees(web, [docs, api])
  assert.ok(!made.ok && made.error.startsWith('api: '), JSON.stringify(made))
  for (const root of [web, docs, api]) assert.deepEqual(branches(root), ['main'])
  assert.deepEqual(readdirSync(join(base, 'three-beside', '.worktrees')), [])
})

test('two repositories of one name get a folder each where the user keeps worktrees', async () => {
  const [web, one, two] = ['web', 'a/api', 'b/api'].map((n) => repository(join(base, 'four', n))) as [string, string, string]
  const folder = join(base, 'four', 'trees')
  mkdirSync(folder)
  const made = await createWorktrees(web, [one, two], { folder })
  assert.ok(made.ok, JSON.stringify(made))
  // Side by side, as they are, in a folder of its name under the session's repository's.
  const container = join(folder, 'web', made.name!)
  assert.deepEqual([made, ...made.others!].map((t) => t.path), [join(container, 'web'), join(container, 'a', 'api'), join(container, 'b', 'api')])
  assert.ok(!existsSync(join(base, 'four', '.worktrees')))
})

test('on a branch that is there already, only the session’s own repository gets one', async () => {
  const [web, api] = ['web', 'api'].map((n) => repository(join(base, 'five', n))) as [string, string]
  git(web, 'branch', 'feature')
  const made = await createWorktrees(web, [api], { branch: 'feature' })
  assert.ok(made.ok, JSON.stringify(made))
  assert.equal(made.others, undefined)
  assert.deepEqual(branches(api), ['main'])
})

test('one cleaned up and made again can be taken away again, wherever the settings put it', async () => {
  const web = repository(join(base, 'again', 'web'))
  // Only what a remote has is cleaned up.
  git(web, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  const folder = join(base, 'again', 'trees')
  mkdirSync(folder)
  const cleanUp = async (tree: { root: string; path: string; branch: string }) => {
    const head = git(tree.path, 'rev-parse', 'HEAD').trim()
    assert.deepEqual(await cleanArchivedWorktree({ ...tree, savedPath: tree.path }, head, async () => true), { removed: true, branchDeleted: false })
    assert.equal(madeFrom(tree.path), null)
  }
  const made = await createWorktrees(web, [], { folder })
  assert.ok(made.ok, JSON.stringify(made))
  assert.equal(made.name, undefined)
  await cleanUp(made)
  // One that was there before its session stays the user's.
  assert.deepEqual(await makeWorktreeAgain(web, made.path, made.branch), { ok: true })
  assert.equal(madeWorktree(web, made.path, made.branch), null)
  git(web, 'worktree', 'remove', made.path)
  assert.deepEqual(await makeWorktreeAgain(web, made.path, made.branch, { keepBranch: false }), { ok: true })
  assert.deepEqual(madeWorktree(web, made.path, made.branch), { root: web, path: made.path, branch: made.branch })

  // On a branch of the user's: it is kept still, even one named and placed as the app does.
  git(web, 'branch', 'worktree-mine')
  const mine = await createWorktrees(web, [], { branch: 'worktree-mine' })
  assert.ok(mine.ok, JSON.stringify(mine))
  await cleanUp(mine)
  assert.deepEqual(await makeWorktreeAgain(web, mine.path, mine.branch, { keepBranch: true }), { ok: true })
  assert.equal(madeWorktree(web, mine.path, mine.branch)?.keepBranch, true)
})
