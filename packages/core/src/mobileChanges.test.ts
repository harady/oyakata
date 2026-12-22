import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addedFile,
  mobileChanges,
  mobileChangesPath,
  mobileFileDiff,
  parseMobileCommit,
  parseMobileFileAsk,
  uncommittedStamp,
  PHONE_DIFF_MAX,
  PHONE_FILES_MAX,
  PHONE_LINE_MAX,
  type BranchFile,
  type DiffLine,
} from './index.ts'
import { parseRelayMessage } from './relay.ts'

const files = (n: number): BranchFile[] => Array.from({ length: n }, (_, i) => ({ path: `src/f${i}.ts`, added: 2, removed: 1 }))

test('a phone lists every file of a small change, with the lines in all', () => {
  const list = mobileChanges({ uncommitted: files(2), committed: files(1), base: 'origin/main' })
  assert.equal(list.uncommitted.length, 2)
  assert.deepEqual(list.total, { files: 3, added: 6, removed: 3 })
  assert.deepEqual(list.unlisted, { uncommitted: 0, committed: 0 })
})

test('of a change of many files it lists the first, and counts them all', () => {
  const list = mobileChanges({ uncommitted: files(1), committed: files(PHONE_FILES_MAX + 25), base: 'main', more: true })
  assert.equal(list.committed.length, PHONE_FILES_MAX)
  assert.deepEqual(list.unlisted, { uncommitted: 0, committed: 25 })
  assert.equal(list.total.files, PHONE_FILES_MAX + 26)
  assert.equal(list.total.added, 2 * (PHONE_FILES_MAX + 26))
  assert.equal(list.more, true)
})

test('a diff that fits is sent whole; of a longer one, how many changed lines are missing is said', () => {
  const short = addedFile('one\ntwo\n')!
  assert.deepEqual(mobileFileDiff(short), { ...short, unsent: 0 })
  // The computer itself keeps the first lines of a very long diff, and counts them all.
  const long = addedFile('line\n'.repeat(1000))!
  const sent = mobileFileDiff(long)
  assert.equal(sent.lines.length, long.lines.length)
  assert.equal(sent.unsent, 1000 - long.lines.length)
  assert.ok(sent.unsent > 0)
})

test('a very long line is cut short, and a diff of many of them ends early', () => {
  const line = (text: string, n: number): DiffLine => ({ kind: 'add', text, newNo: n })
  const one = mobileFileDiff({ lines: [line('x'.repeat(PHONE_LINE_MAX + 1), 1), line('short', 2)], added: 2, removed: 0 })
  assert.equal(one.lines[0]!.text, 'x'.repeat(PHONE_LINE_MAX) + '…')
  assert.equal(one.lines[1]!.text, 'short')
  assert.equal(one.unsent, 0)
  const many = Array.from({ length: 290 }, (_, i) => line('y'.repeat(PHONE_LINE_MAX), i + 1))
  const cut = mobileFileDiff({ lines: many, added: 290, removed: 0 })
  assert.equal(cut.lines.length, PHONE_DIFF_MAX / PHONE_LINE_MAX)
  assert.equal(cut.unsent, 290 - cut.lines.length)
})

test('what a phone asks comes back as it was asked, through the relay too', () => {
  const ask = { group: 'committed', path: 'docs/a b&c=d/été.md', oldPath: 'old/#1?.md' } as const
  const path = mobileChangesPath('s_1', ask)
  const url = new URL(path, 'http://phone')
  assert.equal(url.pathname, '/api/changes')
  assert.equal(url.searchParams.get('session'), 's_1')
  assert.deepEqual(parseMobileFileAsk(url.searchParams), ask)
  assert.ok(parseRelayMessage(JSON.stringify({ id: 1, m: 'GET', p: path })))
  assert.equal(parseMobileFileAsk(new URL(mobileChangesPath('s_1'), 'http://phone').searchParams), undefined)
})

test('a file outside the folder, or one half named, is not asked for', () => {
  const asked = (query: string) => parseMobileFileAsk(new URLSearchParams(query))
  assert.equal(asked('group=uncommitted&path=../secret.txt'), null)
  assert.equal(asked('group=uncommitted&path=/etc/passwd'), null)
  assert.equal(asked('group=uncommitted&path=C:/x'), null)
  assert.equal(asked('group=uncommitted&path=a.ts&from=../b.ts'), null)
  assert.equal(asked('group=staged&path=a.ts'), null)
  assert.equal(asked('path=a.ts'), null)
  assert.equal(asked('group=committed'), null)
})

test('a phone commits only the list it was shown', () => {
  const file = (path: string, added: number): BranchFile => ({ path, added, removed: 0 })
  const shown = (files: BranchFile[]) => ({ uncommitted: files, total: { files: files.length, added: 0, removed: 0 } })
  const a = uncommittedStamp(shown([file('a.ts', 1), file('b.ts', 2)]))
  assert.equal(a, uncommittedStamp(shown([file('a.ts', 1), file('b.ts', 2)])))
  assert.notEqual(a, uncommittedStamp(shown([file('a.ts', 1), file('b.ts', 3)])))
  assert.notEqual(a, uncommittedStamp(shown([file('a.ts', 1), file('b.ts', 2), file('c.ts', 1)])))
  assert.notEqual(a, uncommittedStamp({ ...shown([file('a.ts', 1), file('b.ts', 2)]), more: true }))
  assert.match(a, /^[0-9a-z]{1,20}$/)
  assert.deepEqual(parseMobileCommit({ message: '  Fix it ', stamp: a }), { message: 'Fix it', stamp: a })
  assert.equal(parseMobileCommit({ message: ' ', stamp: a }), null)
  assert.equal(parseMobileCommit({ message: 'x', stamp: '../x' }), null)
  assert.equal(parseMobileCommit({ message: 'x'.repeat(2001), stamp: a }), null)
  assert.equal(parseMobileCommit({ message: 'a\0b', stamp: a }), null)
})
