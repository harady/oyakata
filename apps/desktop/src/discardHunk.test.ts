// One hunk taken out of a file in a real repository: how its lines end, and what is saved meanwhile.

import { strict as assert } from 'node:assert'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { spawnSyncHidden } from './shared/hiddenChild.ts'

/** Told to, the person saves the file right before it is written: after all that is read of it. */
const meanwhile: { save?: () => void } = {}
Object.assign(globalThis, { oyakataMeanwhile: meanwhile })
loadAsBuilt({
  './fileInPlace': `export * from ${JSON.stringify(new URL('./main/fileInPlace.ts', import.meta.url).href)}
    import { replaceFile as real } from ${JSON.stringify(new URL('./main/fileInPlace.ts', import.meta.url).href)}
    export const replaceFile = (...given) => { globalThis.oyakataMeanwhile.save?.(); return real(...given) }`,
})
const { changeDiff, discardDiffHunk, setSessionFolders } = await import('./main/changes.ts')

const base = mkdtempSync(join(tmpdir(), 'oyakata-discard-hunk-'))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5 }))

function repository(name: string, attributes: string, start: string) {
  const root = join(base, name)
  const git = (args: string[], cwd = root) => {
    const done = spawnSyncHidden('git', args, { cwd, encoding: 'utf8' })
    assert.equal(done.status, 0, args.join(' ') + String(done.stderr))
  }
  git(['init', '-q', '-b', 'main', name], base)
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['core.autocrlf', 'false']] as const) git(['config', key, value])
  const file = join(root, 'a.txt')
  writeFileSync(join(root, '.gitattributes'), attributes)
  writeFileSync(file, start)
  git(['add', '.'])
  git(['commit', '-q', '-m', 'Start'])
  setSessionFolders([root])
  const shown = async () => (await changeDiff(root, 'uncommitted', 'a.txt', undefined, 'unstaged'))?.hunkRevision
  return { root, file, shown, text: () => readFileSync(file, 'utf8') }
}

test('a line put back ends as Git writes the file, when nothing in the file says how', async () => {
  const { root, file, shown, text } = repository('crlf', '*.txt text eol=crlf\n', 'old\r\n')
  writeFileSync(file, 'new')
  assert.equal(await discardDiffHunk(root, 'a.txt', await shown(), 0), 'ok')
  assert.equal(text(), 'old\r\n')
  writeFileSync(file, '')
  assert.equal(await discardDiffHunk(root, 'a.txt', await shown(), 0), 'ok')
  assert.equal(text(), 'old\r\n')
})

test('what is saved after the hunk was looked for stays, in an emptied file too', async () => {
  const { root, file, shown, text } = repository('saved', '', 'old\nlast\n')
  for (const now of ['new\nlast\n', '']) {
    writeFileSync(file, now)
    const revision = await shown()
    assert.ok(revision)
    meanwhile.save = () => writeFileSync(file, 'saved meanwhile\n')
    assert.equal(await discardDiffHunk(root, 'a.txt', revision, 0), 'stale')
    delete meanwhile.save
    assert.equal(text(), 'saved meanwhile\n')
  }
})
