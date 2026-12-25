import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt({ './worktrees': 'export const git = (...args) => globalThis.branchGit(...args)' })
const { canDeleteMergedBranch, deleteGitHubBranch } = await import('./main/mergedBranch.ts')

test('only the same head in the same repository, with automatic deletion known to be off', () => {
  const head = 'c'.repeat(40)
  const repo = { full_name: 'Example/App' }
  const settings = { ...repo, permissions: { push: true }, default_branch: 'main', delete_branch_on_merge: false }
  const pr = { number: 7, head: { repo, ref: 'fix', sha: head }, base: { repo, ref: 'main' } }
  const offer = (pull: unknown, project: unknown = settings) => canDeleteMergedBranch(pull, project, 'example/app', 7, 'fix', head)
  assert.ok(offer(pr))
  assert.ok(!offer(pr, null))
  assert.ok(!offer(pr, { ...settings, permissions: { push: false } }))
  assert.ok(!offer(pr, { ...settings, delete_branch_on_merge: true }))
  assert.ok(!offer(pr, { ...settings, default_branch: 'fix' }))
  assert.ok(!offer({ ...pr, base: { repo, ref: 'fix' } }))
  assert.ok(!offer({ ...pr, number: 8 }))
  assert.ok(!offer({ ...pr, head: { ...pr.head, ref: 'other' } }))
  assert.ok(!offer({ ...pr, head: { ...pr.head, sha: 'a'.repeat(40) } }))
  assert.ok(!offer({ ...pr, head: { ...pr.head, repo: { full_name: 'fork/app' } } }))
})

test('a new push after confirmation prevents deletion, even after the last read', async (t) => {
  const remote = mkdtempSync(join(tmpdir(), 'branch-test-'))
  t.after(() => rmSync(remote, { force: true, recursive: true }))
  const local = (...args: string[]) => {
    const result = spawnSync('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', ...args], { cwd: remote, encoding: 'utf8', windowsHide: true })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  local('init', '--template=', '-b', 'main')
  local('commit', '--allow-empty', '-m', 'first')
  const first = local('rev-parse', 'HEAD')
  local('commit', '--allow-empty', '-m', 'second')
  const second = local('rev-parse', 'HEAD')
  local('branch', 'feature/fix')
  const url = 'https://github.com/example/app.git'
  const stand = (cwd: string, args: string[], _timeout: number, _input: unknown, run: { env: NodeJS.ProcessEnv }) => {
    if (args.includes('push')) {
      assert.ok(args.includes(url))
      assert.ok(!args.join(' ').includes('secret'))
    }
    const result = spawnSync('git', args.map((arg) => arg === url ? remote : arg), {
      cwd, windowsHide: true, env: { ...process.env, ...run.env, GIT_ALLOW_PROTOCOL: 'file' },
    })
    return { ok: result.status === 0 }
  }
  ;(globalThis as { branchGit?: unknown }).branchGit = stand
  const remove = (head: string) => deleteGitHubBranch('example/app', 'feature/fix', head, 'secret')
  assert.equal(await remove(first), false)
  assert.equal(local('rev-parse', 'feature/fix'), second)
  assert.equal(await remove(second), true)
  assert.equal(local('branch', '--list', 'feature/fix'), '')
  assert.equal(local('rev-parse', 'main'), second)
})
