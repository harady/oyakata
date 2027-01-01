// What the app keeps of the history worker's lists (main/historyListed.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PastConversation } from '@oyakata/core'
import { historyListed } from './main/historyListed.ts'

const c = (file: string, vendor: string) => ({ file, vendor, cwd: '/work' }) as PastConversation

test('each caller searches its own list, whatever another asked for', () => {
  const listed = historyListed(10)
  listed.note([c('a', 'claude'), c('b', 'codex')], ['claude', 'codex'], 'one')
  listed.note([c('d', 'codex')], ['codex'], 'two')
  assert.deepEqual(listed.searched('one', ['codex', 'claude']), ['a', 'b'])
  assert.deepEqual(listed.searched('one', ['claude']), ['a'])
  assert.deepEqual(listed.searched('two', ['codex']), ['d'])
  assert.deepEqual(listed.searched('three', ['claude']), [])
})

test('only a file listed has a record, and a forgotten one is gone', () => {
  const listed = historyListed(2)
  listed.note([c('a', 'claude')], undefined)
  assert.deepEqual(listed.file('a'), { vendor: 'claude', cwd: '/work' })
  assert.equal(listed.file('b'), undefined)
  assert.equal(listed.file(1), undefined)
  listed.note([c('b', 'claude'), c('d', 'claude')], ['claude'], 'one')
  assert.equal(listed.file('a'), undefined)
  listed.forget('b')
  assert.equal(listed.file('b'), undefined)
  assert.deepEqual(listed.searched('one', ['claude']), ['d'])
})
