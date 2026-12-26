import { test } from 'node:test'
import assert from 'node:assert/strict'
import { followed, followedPath, forgetOpened, noteClosed, noteOpened } from './renderer/src/changesFollow.ts'

const repo = '/work/shop'
const ash = '/work/shop/.claude/worktrees/ash'
const birch = '/work/shop/.claude/worktrees/birch'

test('a file opened in one worktree opens in another of the same repository', () => {
  assert.equal(followedPath({ root: repo, folder: ash, path: 'src/orders.js' }, repo, birch), 'src/orders.js')
  assert.equal(followedPath({ root: repo, folder: ash, path: 'src/orders.js' }, repo, repo), 'src/orders.js')
})

test('not in the folder it was opened in, nor in another repository', () => {
  assert.equal(followedPath({ root: repo, folder: ash, path: 'src/orders.js' }, repo, ash), undefined)
  assert.equal(followedPath({ root: repo, folder: ash, path: 'src/orders.js' }, '/work/api', '/work/api'), undefined)
  assert.equal(followedPath(undefined, repo, birch), undefined)
})

test('closing it by hand, or collapsing all, forgets it', () => {
  noteOpened({ root: repo, folder: ash, path: 'src/orders.js' })
  noteClosed('README.md')
  noteClosed('src/orders.js', '/work/api')
  assert.equal(followed(repo, birch), 'src/orders.js')
  noteClosed('src/orders.js')
  assert.equal(followed(repo, birch), undefined)
  noteOpened({ root: repo, folder: ash, path: 'src/orders.js' })
  forgetOpened()
  assert.equal(followed(repo, birch), undefined)
})
