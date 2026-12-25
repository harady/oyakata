import assert from 'node:assert/strict'
import { test } from 'node:test'
import { linesApart, OtherChangesReader } from './otherChanges.ts'

const message = (uuid: string) => ({ type: 'user', uuid, message: { role: 'user', content: 'x' } })
const edited = (filePath: string, originalFile: string | null, oldString: string, newString: string, more = {}) => ({ type: 'user', uuid: 'r', toolUseResult: { filePath, oldString, newString, originalFile, structuredPatch: [], userModified: false, replaceAll: false, ...more } })
const wrote = (filePath: string, originalFile: string | null, content: string) => ({ type: 'user', uuid: 'r', toolUseResult: { type: 'create', filePath, content, structuredPatch: [], originalFile } })
const read = (messageId: string, entries: object[]) => {
  const reader = new OtherChangesReader(messageId)
  for (const entry of entries) reader.line(JSON.stringify(entry))
  return reader
}

test('lines two texts are apart by', () => {
  assert.equal(linesApart('a\nb\n', 'a\r\nb'), null)
  assert.deepEqual(linesApart('a\n', 'a\nmine\n'), { added: 1, removed: 0 })
  assert.deepEqual(linesApart('a\nb\nc\n', 'a\nx\n\nc\n'), { added: 2, removed: 1 })
  assert.deepEqual(linesApart('', 'a\n'), { added: 1, removed: 0 })
  const long = (mark: string) => Array.from({ length: 1000 }, (_, i) => mark + i).join('\n')
  assert.deepEqual(linesApart(long('a'), long('a') + '\nmine'), { added: 1, removed: 0 })
  assert.equal(linesApart(long('a'), long('b')), 'some')
})

test("what a file holds that Claude's edits did not put there", () => {
  const reader = read('m1', [message('m1'), edited('/w/a.txt', 'a0\n', 'a0', 'a1'), wrote('/w/new.txt', null, 'made\n')])
  assert.equal(reader.of('/w/a.txt', 'a1\n'), null)
  assert.deepEqual(reader.of('/w/a.txt', 'a1\nmine\n'), { added: 1, removed: 0 })
  assert.deepEqual(reader.of('/w/new.txt', 'made\nmine\nmine too\n'), { added: 2, removed: 0 })
  assert.equal(reader.of('/w/not-edited.txt', 'x'), null)
})

test('lines written between two edits count, though the last edit took them in', () => {
  const reader = read('m1', [message('m1'), edited('/w/a.txt', 'a0\n', 'a0', 'a1'), message('m2'), edited('/w/a.txt', 'a1\nmine\n', 'a1', 'a2')])
  assert.deepEqual(reader.of('/w/a.txt', 'a2\nmine\n'), { added: 1, removed: 0 })
  assert.deepEqual(reader.of('/w/a.txt', 'a2\nmine\nlater\n'), { added: 2, removed: 0 })
})

test('what was there before the message is not said to go', () => {
  const entries = [message('m1'), edited('/w/a.txt', 'a0\n', 'a0', 'a1'), message('m2'), edited('/w/a.txt', 'a1\nmine\n', 'a1', 'a2')]
  assert.equal(read('m2', entries).of('/w/a.txt', 'a2\nmine\n'), null)
  // Edited only earlier, and different now: how much of it is newer than the message is not known.
  const later = read('m3', [...entries, message('m3')])
  assert.equal(later.of('/w/a.txt', 'a2\nmine\nand more\n'), 'some')
  assert.equal(later.of('/w/a.txt', 'a2\nmine\n'), null)
  assert.equal(read('m3', [message('m1'), edited('/w/a.txt', 'a0\n', 'a0', 'a1'), message('m3')]).of('/w/a.txt', 'a1\n'), null)
})

test('an edit whose record does not say enough claims nothing', () => {
  const reader = read('m1', [message('m1'), edited('/w/big.txt', undefined as never, 'a', 'b'), edited('/w/gone.txt', 'x\n', 'not in it', 'b')])
  assert.equal(reader.of('/w/big.txt', 'anything'), null)
  assert.equal(reader.of('/w/gone.txt', 'anything'), null)
  reader.line('{"structuredPatch" broken')
})

test('replacing takes the text as it is, once or everywhere, and Windows paths match', () => {
  const reader = read('m1', [message('m1'), edited('C:\\w\\a.txt', 'x x\n', 'x', '$&$1'), edited('C:\\w\\b.txt', 'x x\n', 'x', 'y', { replaceAll: true })])
  assert.equal(reader.of('c:/w/a.txt', '$&$1 x\n'), null)
  assert.equal(reader.of('C:\\w\\b.txt', 'y y\n'), null)
})

test('a notebook is read from its own record', () => {
  const result = (error: string) => ({ type: 'user', uuid: 'r', toolUseResult: { notebook_path: '/w/n.ipynb', original_file: '{\n1\n}', updated_file: '{\n2\n}', error } })
  assert.deepEqual(read('m1', [message('m1'), result('')]).of('/w/n.ipynb', '{\n2\n3\n}'), { added: 1, removed: 0 })
  assert.equal(read('m1', [message('m1'), result('failed')]).of('/w/n.ipynb', '{\n2\n3\n}'), null)
})
