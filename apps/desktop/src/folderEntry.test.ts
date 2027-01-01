// Renaming a file or folder of a session's folder never takes another's place, also when that one
// comes just as the rename is made.

import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { setSessionFolders } = await import('./main/changes.ts')
const { renameFolderEntry } = await import('./main/folderEntry.ts')

const base = mkdtempSync(join(tmpdir(), 'oyakata-rename-'))
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
let made = 0
function folder(): string {
  const root = join(base, String(made++))
  mkdirSync(root)
  setSessionFolders([root])
  return root
}

function make(root: string, name: string, kind: 'file' | 'folder'): void {
  if (kind === 'file') writeFileSync(join(root, name), name)
  else {
    mkdirSync(join(root, name))
    writeFileSync(join(root, name, 'in.txt'), name)
  }
}

const holds = (path: string): string => readFileSync(statSync(path).isDirectory() ? join(path, 'in.txt') : path, 'utf8')

for (const [one, other] of [['file', 'file'], ['file', 'folder'], ['folder', 'file'], ['folder', 'folder']] as const) {
  test(`of a ${one} and a ${other} renamed to one name at once, one is renamed and one stays`, async () => {
    for (let n = 0; n < 10; n++) {
      const root = folder()
      make(root, 'a', one)
      make(root, 'b', other)
      const said = await Promise.all(['a', 'b'].map((from) => renameFolderEntry(root, from, 'both')))
      assert.equal(said.filter((reply) => 'path' in reply).length, 1, JSON.stringify(said))
      const won = 'path' in said[0]! ? 'a' : 'b'
      const stayed = won === 'a' ? 'b' : 'a'
      assert.deepEqual(readdirSync(root).sort(), [stayed, 'both'].sort())
      assert.equal(holds(join(root, 'both')), won)
      assert.equal(holds(join(root, stayed)), stayed)
    }
  })
}

for (const kind of ['file', 'folder'] as const) {
  test(`a ${kind} takes a free name and another case of its own, and no taken one`, async () => {
    const root = folder()
    make(root, 'a', kind)
    mkdirSync(join(root, 'empty'))
    assert.deepEqual(await renameFolderEntry(root, 'a', 'empty'), { error: 'exists' })
    assert.ok('path' in await renameFolderEntry(root, 'a', 'b'))
    assert.ok('path' in await renameFolderEntry(root, 'b', 'B'))
    assert.deepEqual(readdirSync(root).sort(), ['B', 'empty'])
    assert.equal(holds(join(root, 'B')), 'a')
  })
}
