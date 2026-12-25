// Where a chat can be moved, and what stands in the way. With real git, in a temporary folder.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { createInitialState, otherProjectFolders, setRepositoryPreference } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { openedByLink, toWhereOpened, workLocationPlan } = await import('./main/worktrees.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-move-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const repository = (name: string) => {
  const root = join(base, name)
  mkdirSync(join(root, 'part'), { recursive: true })
  git(root, 'init', '-q', '-b', 'main')
  writeFileSync(join(root, 'part', 'file.txt'), name + '\n')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', name)
  return root
}
const app = repository('app')
const appTree = join(base, 'app-tree')
git(app, 'worktree', 'add', '-q', '-b', 'feature', appTree)
const site = repository('site')
const siteTree = join(base, 'site-tree')
git(site, 'worktree', 'add', '-q', '-b', 'pages', siteTree)
const plain = join(base, 'plain')
mkdirSync(plain)

test('another repository: different commits and changes do not stand in the way, and are told', async () => {
  writeFileSync(join(app, 'new.txt'), 'x\n')
  const plan = await workLocationPlan(app, site)
  await rm(join(app, 'new.txt'))
  assert.equal(plan?.elsewhere, true)
  assert.equal(plan?.blocked, null)
  assert.equal(plan?.from.dirty, true)
  assert.deepEqual([plan?.root, plan?.to.cwd, plan?.to.branch, plan?.to.dirty], [site, site, 'main', false])
  // What an agent or a build changes meanwhile is no reason to look again: only the folders are.
  assert.equal((await workLocationPlan(app, site))?.revision, plan?.revision)
})

test('a worktree of another repository is kept as the worktree it is', async () => {
  const plan = await workLocationPlan(app, join(siteTree, 'part'))
  assert.deepEqual([plan?.elsewhere, plan?.root, plan?.to.path, plan?.to.cwd, plan?.to.branch], [true, site, siteTree, join(siteTree, 'part'), 'pages'])
})

test('a folder outside git, both ways', async () => {
  const there = await workLocationPlan(app, plain)
  assert.deepEqual([there?.elsewhere, there?.root, there?.to.path, there?.to.commit], [true, plain, plain, null])
  const back = await workLocationPlan(plain, app)
  assert.deepEqual([back?.elsewhere, back?.root, back?.to.cwd, back?.from.commit], [true, app, app, null])
})

test('within one repository, the checks of a worktree still hold', async () => {
  const plan = await workLocationPlan(app, appTree)
  assert.deepEqual([plan?.elsewhere, plan?.blocked, plan?.root], [undefined, null, app])
  writeFileSync(join(appTree, 'new.txt'), 'x\n')
  assert.equal((await workLocationPlan(app, appTree))?.blocked, 'changes')
  // Nor is there a way around them by a folder inside the worktree.
  assert.equal(await workLocationPlan(app, join(appTree, 'part')), null)
  await rm(join(appTree, 'new.txt'))
  // Another folder of the same checkout has the same files.
  assert.equal((await workLocationPlan(app, join(app, 'part')))?.elsewhere, true)
})

test('no move to where it is, to a file or to a folder that is not there', async () => {
  assert.equal(await workLocationPlan(app, app), null)
  assert.equal(await workLocationPlan(app, join(app, 'part', 'file.txt')), null)
  assert.equal(await workLocationPlan(app, join(base, 'gone')), null)
})

test('a project opened through a link is found again in a worktree there already, and back where it was opened', async () => {
  const link = join(base, 'link')
  symlinkSync(app, link, 'junction')
  const opened = join(link, 'part')
  const { settings } = setRepositoryPreference(createInitialState(), opened, { folders: [plain] }, process.platform)
  const there = await workLocationPlan(opened, appTree)
  assert.deepEqual([there?.blocked, there?.root, there?.to.cwd], [null, app, join(appTree, 'part')])
  assert.deepEqual(await toWhereOpened({ cwd: opened }, there!), there)
  const openedAt = openedByLink({ cwd: opened }, app)
  const moved = { cwd: there!.to.cwd, worktree: { root: app, path: appTree, branch: 'feature', existing: true as const, openedAt } }
  assert.deepEqual(otherProjectFolders(settings, moved), [plain])
  const back = await workLocationPlan(moved.cwd, app)
  assert.equal(back?.to.cwd, join(app, 'part'))
  assert.equal((await toWhereOpened(moved, back!)).to.cwd, opened)
  // The link gone, or leading elsewhere: the folder itself.
  assert.equal((await toWhereOpened({ ...moved, worktree: { ...moved.worktree, openedAt: join(base, 'gone', 'part') } }, back!)).to.cwd, join(app, 'part'))
  assert.equal((await toWhereOpened({ ...moved, worktree: { ...moved.worktree, openedAt: link } }, back!)).to.cwd, join(app, 'part'))
  // Opened as it is: nothing to keep.
  assert.equal(openedByLink({ cwd: join(app, 'part') }, app), undefined)
})
