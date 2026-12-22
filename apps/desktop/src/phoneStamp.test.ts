import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { commitStamp } from './main/phoneStamp.ts'

test('the stamp of the uncommitted files changes with what is in them, not only their line counts', async () => {
  const top = mkdtempSync(join(tmpdir(), 'oyakata-stamp-'))
  try {
    writeFileSync(join(top, 'a.txt'), 'one\n')
    const files = [{ path: 'a.txt', added: 1, removed: 0 }]
    const first = await commitStamp(top, files, false)
    assert.equal(first, await commitStamp(top, files, false))
    writeFileSync(join(top, 'a.txt'), 'two\n')
    assert.notEqual(first, await commitStamp(top, files, false))
    assert.notEqual(first, await commitStamp(top, [...files, { path: 'b.txt', added: 1, removed: 0 }], false))
    assert.notEqual(first, await commitStamp(top, files, true))
    assert.match(first, /^[0-9a-f]{20}$/)
  } finally {
    rmSync(top, { recursive: true, force: true })
  }
})
