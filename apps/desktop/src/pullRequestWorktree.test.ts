// A worktree on a pull request from a fork is at the commit the person was asked about, or none is
// made. With real git, in a temporary folder.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { inTrustedFolders, loadAsBuilt } from './mainImports.ts'

inTrustedFolders()
loadAsBuilt()
const { createWorktreeForPullRequest, startMadeWorktrees } = await import('./main/worktrees.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-pull-request-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
startMadeWorktrees(join(base, 'worktrees-made.json'))
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** A repository, and a pull request of its remote from a fork; `push` adds a commit to it and gives its ID. */
function forked(name: string): { root: string; push: (from?: string) => string; make: (head?: string) => ReturnType<typeof createWorktreeForPullRequest>; seen: () => string } {
  const [remote, root, fork] = ['origin.git', 'app', 'fork'].map((n) => join(base, name, n)) as [string, string, string]
  mkdirSync(root, { recursive: true })
  git(base, 'init', '-q', '--bare', '-b', 'main', remote)
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'commit', '-q', '--allow-empty', '-m', 'first')
  git(root, 'remote', 'add', 'origin', remote)
  git(root, 'push', '-q', 'origin', 'main')
  git(base, 'clone', '-q', remote, fork)
  let n = 0
  return {
    root,
    push: (from) => {
      if (from) git(fork, 'reset', '-q', '--hard', from)
      writeFileSync(join(fork, `${++n}.txt`), `${n}\n`)
      git(fork, 'add', '.')
      git(fork, 'commit', '-qm', String(n))
      git(fork, 'push', '-qf', 'origin', 'HEAD:refs/pull/8/head')
      return git(fork, 'rev-parse', 'HEAD')
    },
    make: (head) => createWorktreeForPullRequest(root, { number: 8, title: '', state: 'open', url: 'https://github.com/example/app/pull/8', branch: 'main', fork: true, repo: 'example/app', ...(head ? { head } : {}) }),
    seen: () => git(root, 'for-each-ref', '--format=%(refname)', 'refs/oyakata', 'refs/heads/pr-8'),
  }
}

test('it is made at that commit, and not when another is there by then', async () => {
  const { push, make, seen } = forked('one')
  const asked = push()
  const later = push()
  assert.deepEqual(await make(asked), { ok: false, error: 'The pull request changed while it was fetched. Try again.' })
  assert.deepEqual(await make(), { ok: false, error: 'The pull request could not be read.' })
  assert.equal(seen(), '', 'nothing of it is left')
  const made = await make(later)
  assert.ok(made.ok, JSON.stringify(made))
  assert.deepEqual([made.branch, git(made.path, 'rev-parse', 'HEAD'), seen()], ['pr-8', later, 'refs/heads/pr-8'])
})

test('worked on before: it moves on with the pull request, and keeps commits made here', async () => {
  const { root, push, make } = forked('two')
  const first = await make(push())
  assert.ok(first.ok)
  const second = push()
  assert.match(((await make(second)) as { error: string }).error, /checked out in another worktree/)
  git(root, 'worktree', 'remove', '--force', first.path)
  const moved = await make(second)
  assert.ok(moved.ok, JSON.stringify(moved))
  assert.equal(git(moved.path, 'rev-parse', 'HEAD'), second)
  git(moved.path, 'commit', '-q', '--allow-empty', '-m', 'made here')
  const own = git(moved.path, 'rev-parse', 'HEAD')
  git(root, 'worktree', 'remove', '--force', moved.path)
  const again = await make(second)
  assert.ok(again.ok, JSON.stringify(again))
  assert.equal(git(again.path, 'rev-parse', 'HEAD'), own)
})

test('a branch here that went another way is left alone, and said', async () => {
  const { root, push, make } = forked('three')
  const first = await make(push())
  assert.ok(first.ok)
  git(root, 'worktree', 'remove', '--force', first.path)
  const was = git(root, 'rev-parse', 'pr-8')
  assert.match(((await make(push('origin/main'))) as { error: string }).error, /separate ways/)
  assert.equal(git(root, 'rev-parse', 'pr-8'), was)
})
