// A repository with a path over 260 characters (a deep node_modules, a monorepo) must still
// show its changes and still get a worktree: git for Windows stops at 260 unless told otherwise.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const worktrees = readFileSync(new URL('./main/worktrees.ts', import.meta.url), 'utf8')

test('every git the app runs, and every git run for gh, turns long paths on', () => {
  assert.match(worktrees, /const SAFE_GIT = \[[^\]]*'core\.longpaths=true'/)
  assert.match(worktrees, /SAFE_GIT_ENV[^\n]*GIT_CONFIG_KEY_1: 'core\.longpaths', GIT_CONFIG_VALUE_1: 'true'/)
  assert.match(worktrees, /SAFE_GIT_ENV[^\n]*GIT_CONFIG_COUNT: '2'/)
})

const base = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com']
const run = (cwd: string, args: string[]) => execFileSync('git', [...base, ...args], { cwd, encoding: 'utf8', windowsHide: true })

test('with long paths on, changes and worktrees work for a path over 260 characters', () => {
  const root = mkdtempSync(join(tmpdir(), 'oyakata-long-'))
  try {
    const repo = join(root, 'repo')
    mkdirSync(repo)
    const long = ['-c', 'core.longpaths=true']
    run(repo, ['init', '-q', '-b', 'main'])
    const folder = Array.from({ length: 12 }, (_, i) => `part-${i}-xxxxxxxxxxxxxxxxxxxx`).join('/')
    const file = `${folder}/file.txt`
    mkdirSync(join(repo, folder), { recursive: true })
    writeFileSync(join(repo, file), 'one\n')
    run(repo, [...long, 'add', '-A'])
    run(repo, [...long, 'commit', '-qm', 'first'])
    writeFileSync(join(repo, file), 'two\n')
    assert.match(run(repo, [...long, 'status', '--porcelain=v2']), /file\.txt/)
    assert.match(run(repo, [...long, 'diff', '--stat']), /file\.txt/)
    run(repo, [...long, 'worktree', 'add', '--no-track', '-b', 'long', join(root, 'wt'), 'main'])
    assert.equal(run(join(root, 'wt'), [...long, 'show', `HEAD:${file}`]).trim(), 'one')
    run(repo, [...long, 'worktree', 'remove', '--force', join(root, 'wt')])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
