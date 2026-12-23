import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createInitialState, projectMuted, setProjectMuted } from './index.ts'

test('a project muted under one path is muted under the others that lead to its folder', () => {
  const places: Record<string, string> = { '/home/me/shop': '/data/shop', '/data/shop': '/data/shop', '/data/other': '/data/other' }
  const placeOf = (folder: string) => places[folder]
  // Muted before its first worktree, which git names by the real place.
  const muted = setProjectMuted(createInitialState(), ['/home/me/shop'], true, 'linux', placeOf)
  const tree = { path: '/data/shop/.worktrees/try', root: '/data/shop', branch: 'try' }
  assert.equal(projectMuted(muted.settings, { cwd: tree.path, worktree: tree }, 'linux', placeOf), true)
  assert.equal(projectMuted(muted.settings, { cwd: '/data/other' }, 'linux', placeOf), false)
  // Lifted from either path, it is lifted for all of it.
  const lifted = setProjectMuted(muted, ['/data/shop'], false, 'linux', placeOf)
  assert.equal(projectMuted(lifted.settings, { cwd: '/home/me/shop' }, 'linux', placeOf), false)
  // While a place is not known, the path decides.
  assert.equal(projectMuted(muted.settings, { cwd: '/data/shop' }, 'linux', () => undefined), false)
})
