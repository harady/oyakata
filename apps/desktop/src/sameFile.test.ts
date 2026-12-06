import assert from 'node:assert/strict'
import test from 'node:test'
import { isSameEntry } from './main/sameFile.ts'

test('two names are one entry only when device and inode both match', () => {
  assert.equal(isSameEntry({ dev: 1n, ino: 7n }, { dev: 1n, ino: 7n }), true)
  assert.equal(isSameEntry({ dev: 1n, ino: 7n }, { dev: 1n, ino: 8n }), false)
  assert.equal(isSameEntry({ dev: 1n, ino: 7n }, { dev: 2n, ino: 7n }), false)
})
