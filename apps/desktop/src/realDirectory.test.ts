import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { isInRealDirectory } from './main/realDirectory.ts'

test('a setup folder is matched by its real directory', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'oyakata-real-directory-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const worktree = join(tmp, 'Feature')
  const nested = join(worktree, 'src')
  const sibling = join(tmp, 'Feature-backup')
  await mkdir(nested, { recursive: true })
  await mkdir(sibling)

  assert.equal(await isInRealDirectory(worktree, worktree), true)
  assert.equal(await isInRealDirectory(nested, worktree), true)
  assert.equal(await isInRealDirectory(sibling, worktree), false)
  assert.equal(await isInRealDirectory(join(tmp, 'missing'), worktree), false)

  const otherCase = join(tmp, 'feature')
  const sameDirectory = await realpath(otherCase).catch(() => null) === await realpath(worktree)
  if (!sameDirectory) await mkdir(otherCase)
  assert.equal(await isInRealDirectory(otherCase, worktree), sameDirectory)

  const linkOut = join(worktree, 'outside')
  await symlink(sibling, linkOut, 'junction')
  assert.equal(await isInRealDirectory(linkOut, worktree), false)
})
