// The lines a phone is sent of a changed file: those of the files it may read, as in Files.

import { strict as assert } from 'node:assert'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { spawnSyncHidden } from './shared/hiddenChild.ts'

loadAsBuilt()
const { phoneChanges } = await import('./main/phoneChanges.ts')
const { setSessionFolders } = await import('./main/changes.ts')

const root = mkdtempSync(join(tmpdir(), 'oyakata-phone-changes-'))
after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

const git = (...args: string[]) => {
  const run = spawnSyncHidden('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: root, encoding: 'utf8' })
  assert.equal(run.status, 0, String(run.stderr))
}

test('a folder in no repository is said to be in none', async () => {
  const plain = mkdtempSync(join(tmpdir(), 'oyakata-phone-plain-'))
  after(() => rm(plain, { recursive: true, force: true, maxRetries: 5 }))
  setSessionFolders([plain])
  const answer = await phoneChanges(plain)
  assert.ok('changes' in answer && answer.changes.outside && !answer.changes.unread)
})

test('a changed file is sent line by line, but not one that Files keeps from the phone', async () => {
  setSessionFolders([root])
  git('init', '-q')
  writeFileSync(join(root, 'settings.pem'), 'one\n')
  git('add', '.')
  git('commit', '-q', '-m', 'Start')
  git('mv', 'settings.pem', 'settings.txt')
  for (const name of ['main.ts', '.env', '.env.example']) writeFileSync(join(root, name), 'A=1\n')

  const diffOf = async (path: string, oldPath?: string) => {
    const answer = await phoneChanges(root, { group: 'uncommitted', path, ...(oldPath ? { oldPath } : {}) })
    assert.ok('diff' in answer)
    return answer.diff
  }
  assert.equal((await diffOf('main.ts'))?.added, 1)
  assert.equal((await diffOf('.env.example'))?.added, 1)
  assert.equal(await diffOf('.env'), null)
  assert.equal(await diffOf('settings.txt', 'settings.pem'), null)

  // The file is still in the list, with how much changed.
  const listed = await phoneChanges(root)
  assert.ok('changes' in listed && listed.changes.uncommitted.some((f) => f.path === '.env'))
})
