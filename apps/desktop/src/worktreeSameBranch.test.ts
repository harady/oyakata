// Two starts that want one branch at the same time: one gets a worktree, the other is told the branch
// is in use. With real git, in temporary folders.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-same-branch-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: 'pipe' })
const { makeOnBranch, makeWorktreeAgain } = await import('./main/worktrees.ts')
const ROUNDS = 3
const inUse = (branch: string) => `The branch ${branch} is checked out in another worktree.`

function repository(name: string): string {
  const root = join(base, name)
  mkdirSync(root, { recursive: true })
  git(root, 'init', '-q', '-b', 'main')
  writeFileSync(join(root, 'file.txt'), 'one\n')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'first')
  return root
}
const holding = (root: string, branch: string) => git(root, 'worktree', 'list', '--porcelain').split(/\r?\n/).filter((line) => line === `branch refs/heads/${branch}`).length
function oneOfTwo(results: { ok: boolean; error?: string }[], branch: string) {
  assert.deepEqual(results.map((r) => (r.ok ? 'made' : r.error)).sort(), [inUse(branch), 'made'].sort())
}

test('two starts on one branch at once make one worktree', async () => {
  const root = repository('local')
  for (let n = 0; n < ROUNDS; n++) {
    const branch = `topic-${n}`
    git(root, 'branch', branch)
    oneOfTwo(await Promise.all(['a', 'b'].map((who) => makeOnBranch(root, root, { branch }, { name: `${who}${n}` }))), branch)
    assert.equal(holding(root, branch), 1)
  }
})

test("two starts on a remote's branch at once make one worktree", async () => {
  const origin = repository('origin')
  for (let n = 0; n < ROUNDS; n++) git(origin, 'branch', `theirs-${n}`)
  const root = join(base, 'clone')
  git(base, 'clone', '-q', origin, root)
  for (let n = 0; n < ROUNDS; n++) {
    const branch = `theirs-${n}`
    oneOfTwo(await Promise.all(['a', 'b'].map((who) => makeOnBranch(root, root, { branch, from: `origin/${branch}` }, { name: `${who}${n}` }))), branch)
    assert.equal(holding(root, branch), 1)
  }
})

test('two worktrees made again on one branch at once: one is made', async () => {
  const root = repository('again')
  for (let n = 0; n < ROUNDS; n++) {
    const branch = `back-${n}`
    git(root, 'branch', branch)
    oneOfTwo(await Promise.all(['a', 'b'].map((who) => makeWorktreeAgain(root, join(base, `again-${who}${n}`), branch))), branch)
    assert.equal(holding(root, branch), 1)
  }
})
