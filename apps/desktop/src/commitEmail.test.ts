import { strict as assert } from 'node:assert'
import { mkdtempSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { spawnSyncHidden } from './shared/hiddenChild.ts'

loadAsBuilt()
const { setSessionFolders } = await import('./main/changes.ts')
const { commitEmail } = await import('./main/commitEmail.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-commit-email-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5 }))

/** A repository with one empty commit by each of `authors`, oldest first. */
function repository(name: string, authors: [name: string, email: string][]) {
  const root = join(base, name)
  const git = (args: string[], cwd = root) => {
    const done = spawnSyncHidden('git', args, { cwd, encoding: 'utf8' })
    assert.equal(done.status, 0, args.join(' ') + String(done.stderr))
  }
  git(['init', '-q', '-b', 'main', name], base)
  for (const [by, email] of authors) git(['-c', `user.name=${by}`, '-c', `user.email=${email}`, 'commit', '-q', '--allow-empty', '-m', 'One'])
  git(['config', 'user.name', 'Sam Field'])
  const as = (email: string) => git(['config', 'user.email', email])
  as('private@example.com')
  setSessionFolders([root])
  return { root, as }
}

test('an email the person has not committed with here is said, with the one they have', async () => {
  const { root, as } = repository('work', [['Sam Field', 'old@example.com'], ['sam field', 'work@example.com'], ['Alex Hill', 'alex@example.com']])
  assert.deepEqual(await commitEmail(root), { email: 'private@example.com', usual: 'work@example.com' })
  as('Old@example.com')
  assert.equal(await commitEmail(root), null, 'one used here before')
})

test('nothing is said where nothing tells which one is meant', async () => {
  assert.equal(await commitEmail(repository('others', [['Alex Hill', 'alex@example.com']]).root), null, 'no commit of theirs')
  assert.equal(await commitEmail(repository('empty', []).root), null, 'no commit at all')
  assert.equal(await commitEmail(repository('pages', [['Sam Field', '1+sam@users.noreply.github.com']]).root), null, "only made on GitHub's pages")
  assert.equal(await commitEmail(join(base, 'work')), null, 'not a folder of a session')
})

test("a commit made on GitHub's pages is not taken for the usual email, but one set here is known by it", async () => {
  const { root, as } = repository('both', [['Sam Field', 'work@example.com'], ['Sam Field', '1+sam@users.noreply.github.com']])
  assert.deepEqual(await commitEmail(root), { email: 'private@example.com', usual: 'work@example.com' })
  as('1+sam@users.noreply.github.com')
  assert.equal(await commitEmail(root), null)
})
