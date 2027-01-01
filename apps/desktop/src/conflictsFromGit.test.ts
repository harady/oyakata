// A clash is what Git says it is, whatever left it: a cherry-pick, a revert, a stash put back or a
// squash leaves one as a merge does, and unstaging such a file would take the other sides with it.

import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { spawnSyncHidden } from './shared/hiddenChild.ts'

loadAsBuilt({
  './appState': 'export const savedSettings = () => ({}); export const sessionById = () => undefined',
})
const { branchChanges, setSessionFolders, stageChangeFile } = await import('./main/changes.ts')
const { stageChangeFiles } = await import('./main/changesAtOnce.ts')
const { noteTrustSettings } = await import('./main/folderTrust.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-clash-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5 }))
noteTrustSettings({ commands: {}, trustedFolders: [base] })

const OPERATIONS = [
  { name: 'cherry-pick', start: ['cherry-pick', 'side'], finish: ['cherry-pick', '--continue'] },
  { name: 'revert', start: ['revert', '--no-edit', 'HEAD~1'], finish: ['revert', '--continue'] },
  { name: 'stash pop', start: ['stash', 'pop'], finish: ['commit', '-q', '-m', 'Both'] },
  { name: 'merge --squash', start: ['merge', '--squash', 'side'], finish: ['commit', '-q', '-m', 'Both'] },
]

for (const operation of OPERATIONS) {
  test(`a file that clashes in a ${operation.name} has no staged side to take back`, async () => {
    const root = join(base, operation.name.replace(/\W+/g, '-'))
    mkdirSync(root)
    const git = (args: string[], clashes = false) => {
      const run = spawnSyncHidden('git', args, { cwd: root, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } })
      assert.equal(run.status === 0, !clashes, `git ${args.join(' ')}: ${run.stdout}${run.stderr}`)
      return String(run.stdout)
    }
    const write = (text: string) => writeFileSync(join(root, 'f.txt'), `first\n${text}\nlast\n`)
    const commit = (text: string) => { write(text); git(['commit', '-q', '-a', '-m', text]) }
    git(['init', '-q', '-b', 'main'])
    for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['core.autocrlf', 'false']]) git(['config', key!, value!])
    write('start')
    git(['add', '.'])
    git(['commit', '-q', '-m', 'Start'])
    if (operation.name === 'stash pop') {
      write('side')
      git(['stash', 'push', '-q'])
      commit('main')
    } else if (operation.name === 'revert') {
      commit('middle')
      commit('main')
    } else {
      git(['switch', '-q', '-c', 'side'])
      commit('side')
      git(['switch', '-q', 'main'])
      commit('main')
    }
    git(operation.start, true)
    setSessionFolders([root])
    const unmerged = () => git(['ls-files', '--unmerged']).split('\n').filter(Boolean).length
    const sides = unmerged()
    assert.equal(sides, 3)

    assert.deepEqual((await branchChanges(root, 'staged')).conflicts, ['f.txt'])
    assert.equal(await stageChangeFile(root, false, 'f.txt', undefined), 'failed')
    assert.deepEqual(await stageChangeFiles(root, false, [{ path: 'f.txt', untracked: false }]), { done: 0, failed: ['f.txt'], filtered: [] })
    assert.equal(unmerged(), sides)

    // Resolved and staged, it is staged like any other, and the operation can be finished.
    write('both')
    assert.equal(await stageChangeFile(root, true, 'f.txt', undefined), 'ok')
    assert.deepEqual((await branchChanges(root, 'staged')).conflicts, [])
    git(operation.finish)
    assert.equal(git(['status', '--porcelain', '--untracked-files=no']), '')
  })
}
