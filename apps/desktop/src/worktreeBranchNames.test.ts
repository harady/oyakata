// A new worktree starts from the branch that was picked, whatever git lets it be called, or says it cannot; never from another in silence. With real git, in a temporary folder.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

Object.assign(process.env, { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'Test', GIT_CONFIG_KEY_1: 'user.email', GIT_CONFIG_VALUE_1: 'test@example.com' })
loadAsBuilt()
const { createWorktree, startingPoints, worktreeOptionsFrom } = await import('./main/worktrees.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-names-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()

const NAMES = ['fix/#12-login', 'bump/@types/node+react', 'caf\u00e9/(draft)', 'plain']
const remote = join(base, 'remote')
const root = join(base, 'app')
mkdirSync(remote)
git(remote, 'init', '-q', '-b', 'main')
git(remote, 'commit', '-q', '--allow-empty', '-m', 'first')
for (const name of NAMES) {
  git(remote, 'switch', '-q', '-c', name, 'main')
  git(remote, 'commit', '-q', '--allow-empty', '-m', `on ${name}`)
}
git(remote, 'switch', '-q', 'main')
git(base, 'clone', '-q', remote, root)

/** As the page's words reach it (see worktreeIpc.ts). */
const make = (options: object) => createWorktree(root, worktreeOptionsFrom(options))
const subject = (path: string) => git(path, 'log', '-1', '--format=%s')

for (const name of NAMES) {
  test(`a worktree starts from ${name}, and can be on it`, async () => {
    assert.ok((await startingPoints(root))?.branches.includes(`origin/${name}`), 'it is listed')
    const from = await make({ from: `origin/${name}` })
    assert.ok(from.ok, from.ok ? '' : from.error)
    assert.equal(subject(from.path), `on ${name}`)
    assert.equal(from.olderBase, undefined, 'fetched')
    const on = await make({ branch: `origin/${name}` })
    assert.ok(on.ok, on.ok ? '' : on.error)
    assert.deepEqual([on.branch, subject(on.path)], [name, `on ${name}`])
  })
}

test('one that is no branch is refused, and nothing is made from another', async () => {
  const before = git(root, 'worktree', 'list')
  for (const name of ['gone', 'a b', '--orphan', 'x..y', 'main~1', '+main', '@{-1}']) {
    assert.deepEqual(await make({ from: name }), { ok: false, error: `There is no branch ${name} to start from.` })
    assert.deepEqual(await make({ branch: name }), { ok: false, error: `There is no branch ${name}.` })
  }
  assert.equal(git(root, 'worktree', 'list'), before)
})

test('a name typed that is in use only as a branch is refused with another to be chosen: trying again would not help', async () => {
  const made = await make({ name: 'typed-once' })
  assert.ok(made.ok, JSON.stringify(made))
  git(root, 'worktree', 'remove', '--force', made.path)
  assert.deepEqual(await make({ name: 'typed-once' }), { ok: false, error: 'The name typed-once is taken. Please choose another.' })
})
