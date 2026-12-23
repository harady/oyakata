import assert from 'node:assert/strict'
import test from 'node:test'
import { chosenLines, readConflicts } from './conflicts.ts'

const clash = ['<<<<<<< HEAD', 'mine', '=======', 'theirs', '>>>>>>> topic']

test('a whole clash is a place, with what Git named its sides', () => {
  const found = readConflicts(['before', ...clash, 'after', ...clash])
  assert.deepEqual(found, {
    places: [
      { start: 2, middle: 4, end: 6, current: 'HEAD', incoming: 'topic' },
      { start: 8, middle: 10, end: 12, current: 'HEAD', incoming: 'topic' },
    ],
    broken: null,
  })
})

test('either side, or both with the current one first', () => {
  const [place] = readConflicts(clash).places
  assert.deepEqual(chosenLines(clash, place!, 'current'), ['mine'])
  assert.deepEqual(chosenLines(clash, place!, 'incoming'), ['theirs'])
  assert.deepEqual(chosenLines(clash, place!, 'both'), ['mine', 'theirs'])
})

test('a side can be empty', () => {
  const lines = ['<<<<<<< HEAD', '=======', 'theirs', '>>>>>>> topic']
  const [place] = readConflicts(lines).places
  assert.deepEqual(chosenLines(lines, place!, 'current'), [])
  assert.deepEqual(chosenLines(lines, place!, 'both'), ['theirs'])
})

test('the ancestor Git was asked to write is never kept, even when it clashed itself', () => {
  const lines = ['<<<<<<< HEAD', 'mine', '||||||| 1a2b3c4', '<<<<<<<<< one', 'a', '=========', 'b', '>>>>>>>>> two', '=======', 'theirs', '>>>>>>> topic']
  const found = readConflicts(lines)
  assert.equal(found.broken, null)
  assert.equal(found.places.length, 1)
  assert.equal(found.places[0]!.base, 3)
  assert.deepEqual(chosenLines(lines, found.places[0]!, 'both'), ['mine', 'theirs'])
})

test('lines that end in CRLF are read, and kept as they are', () => {
  const lines = clash.map((line) => line + '\r')
  const [place] = readConflicts(lines).places
  assert.equal(place!.incoming, 'topic')
  assert.deepEqual(chosenLines(lines, place!, 'both'), ['mine\r', 'theirs\r'])
})

test('nothing is offered where the markers are not whole', () => {
  const none = (lines: string[], broken: number) => assert.deepEqual(readConflicts(lines), { places: [], broken })
  none(['<<<<<<< HEAD', 'mine', '>>>>>>> topic'], 1)
  none(['<<<<<<< HEAD', 'mine', '=======', 'theirs'], 1)
  none(['mine', '=======', 'theirs', '>>>>>>> topic'], 4)
  // Which of the two parts the sides cannot be told.
  none(['<<<<<<< HEAD', 'Title', '=======', 'mine', '=======', 'theirs', '>>>>>>> topic'], 1)
  none(['<<<<<<< HEAD', 'mine', '=======', '||||||| base', 'theirs', '>>>>>>> topic'], 1)
  // One clash inside another, whole as the inner one looks.
  none(['<<<<<<< HEAD', ...clash, '=======', 'theirs', '>>>>>>> topic'], 1)
})

test('a whole place beside a broken one is still given', () => {
  const found = readConflicts([...clash, '<<<<<<< HEAD', 'mine', '>>>>>>> topic', ...clash])
  assert.deepEqual(found.places.map((place) => place.start), [1, 9])
  assert.equal(found.broken, 6)
})

test('what only looks like markers is text', () => {
  assert.deepEqual(readConflicts(['Title', '=======', '<<<<<<<HEAD', '<<<<<< six', ' <<<<<<< HEAD', '>>>>>>>x']), { places: [], broken: null })
})
