import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyName, markFor, parseFileMarks, sortEntries } from './index.ts'

test('a copy takes the name file managers give copies, a dotfile kept whole', () => {
  assert.equal(copyName('notes.md', 0), 'notes.md')
  assert.equal(copyName('notes.md', 1), 'notes copy.md')
  assert.equal(copyName('notes.md', 2), 'notes copy 2.md')
  assert.equal(copyName('archive.tar.gz', 1), 'archive.tar copy.gz')
  assert.equal(copyName('.env', 1), '.env copy')
  assert.equal(copyName('src', 3), 'src copy 3')
})

const status = [' M src/app.ts', 'A  src/new.ts', ' D old.ts', 'UU src/both.ts', '?? notes/', '?? scratch.txt', '!! node_modules/', '!! src/gen/out.js', ''].join('\0')

test('git status gives each changed file its mark', () => {
  const marks = parseFileMarks(status)
  assert.equal(markFor(marks, 'src/app.ts', false), 'modified')
  assert.equal(markFor(marks, 'src/new.ts', false), 'added')
  assert.equal(markFor(marks, 'old.ts', false), 'deleted')
  assert.equal(markFor(marks, 'src/both.ts', false), 'conflict')
  assert.equal(markFor(marks, 'scratch.txt', false), 'untracked')
  assert.equal(markFor(marks, 'src/gen/out.js', false), 'ignored')
  assert.equal(markFor(marks, 'README.md', false), null)
})

test('a folder reported as a whole marks everything in it', () => {
  const marks = parseFileMarks(status)
  assert.equal(markFor(marks, 'notes', true), 'untracked')
  assert.equal(markFor(marks, 'notes/a/b.md', false), 'untracked')
  assert.equal(markFor(marks, 'node_modules', true), 'ignored')
  assert.equal(markFor(marks, 'node_modules/x/index.js', false), 'ignored')
  // Only that folder: a name that starts the same is another one.
  assert.equal(markFor(marks, 'notes2', true), null)
  // One inside another folder marks its own files alone, and not the folders above it.
  const inner = parseFileMarks('!! apps/web/build/\0')
  assert.equal(markFor(inner, 'apps/web/build/js/a.js', false), 'ignored')
  assert.equal(markFor(inner, 'apps/web', true), null)
  assert.equal(markFor(inner, 'apps/web/buildings', true), null)
})

test('in a new folder with an ignored one in it, the outer mark is shown, wherever the list starts', () => {
  const out = '?? new/\0!! new/build/\0'
  assert.equal(markFor(parseFileMarks(out), 'new/build/js/a.js', false), 'untracked')
  assert.equal(markFor(parseFileMarks(out, 'new'), 'build/js/a.js', false), 'untracked')
  assert.equal(markFor(parseFileMarks(out, 'new/build'), 'js/a.js', false), 'untracked')
})

test('a folder shows the mark that matters most of its files, but not an ignored one', () => {
  const marks = parseFileMarks(status)
  assert.equal(markFor(marks, 'src', true), 'conflict')
  assert.equal(markFor(marks, 'src/gen', true), null)
  assert.equal(markFor(parseFileMarks(' M a/b/c.ts\0?? a/d.ts\0'), 'a', true), 'modified')
  assert.equal(markFor(parseFileMarks(' M a/b/c.ts\0'), 'a/b', true), 'modified')
})

test('for a folder inside the repository, the marks are of its files, from it', () => {
  const marks = parseFileMarks([' M apps/web/src/a.ts', ' M apps/api/b.ts', '?? apps/web/new/', ''].join('\0'), 'apps/web')
  assert.equal(markFor(marks, 'src/a.ts', false), 'modified')
  assert.equal(markFor(marks, 'src', true), 'modified')
  assert.equal(markFor(marks, 'new/x.ts', false), 'untracked')
  assert.equal(markFor(marks, 'b.ts', false), null)
  // A new or ignored folder that holds it: everything in it is so.
  assert.equal(markFor(parseFileMarks('?? apps/\0', 'apps/web'), 'any/file.ts', false), 'untracked')
})

test('lines that are not changes are left out', () => {
  const marks = parseFileMarks(['', 'xx', '   ', ''].join('\0'))
  assert.equal(marks.files.size + marks.wholeFolders.size, 0)
})

test('folders come first, then files, by name as people sort them', () => {
  const sorted = sortEntries([
    { name: 'b10.ts', folder: false },
    { name: 'src', folder: true },
    { name: 'B2.ts', folder: false },
    { name: '.github', folder: true },
    { name: 'a.ts', folder: false },
  ])
  assert.deepEqual(
    sorted.map((e) => e.name),
    ['.github', 'src', 'a.ts', 'B2.ts', 'b10.ts'],
  )
})
