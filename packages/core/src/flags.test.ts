import { test } from 'node:test'
import assert from 'node:assert/strict'
import { firstValues, readFlags, type FlagWords } from './flags.ts'

const say: FlagWords = {
  unknown: (flag) => `unknown ${flag}`,
  noValue: (flag) => `no value ${flag}`,
  twice: (key, flag) => `twice ${key} ${flag}`,
  takesNoValue: (flag) => `takes none ${flag}`,
}
const read = (rest: string[], spec: Parameters<typeof readFlags>[1]) => readFlags(rest, spec, say)

test('values by either form, words around them, and only words after --', () => {
  const got = read(['a', '--to', 'Docs', 'b', '--limit=3', '--', '--to', 'c'], { valued: ['to', 'limit'] })
  assert.ok(!('ok' in got))
  assert.deepEqual(got.values, { to: ['Docs'], limit: ['3'] })
  assert.deepEqual(got.words, ['a', 'b', '--to', 'c'])
  assert.deepEqual(firstValues(got.values), { to: 'Docs', limit: '3' })
  // A value may itself start with --, and the part after the first = is the value.
  assert.deepEqual((read(['--to', '--x', '--limit=a=b'], { valued: ['to', 'limit'] }) as { values: object }).values, { to: ['--x'], limit: ['a=b'] })
})

test('what is refused, and in which order', () => {
  assert.deepEqual(read(['--nope'], { valued: ['to'] }), { ok: false, message: 'unknown nope' })
  assert.deepEqual(read(['--to'], { valued: ['to'] }), { ok: false, message: 'no value to' })
  assert.deepEqual(read(['--to', 'a', '--to', 'b'], { valued: ['to'] }), { ok: false, message: 'twice to to' })
  // Given again with no value: by default the missing value is said, with twiceFirst the second time.
  assert.deepEqual(read(['--to', 'a', '--to'], { valued: ['to'] }), { ok: false, message: 'no value to' })
  assert.deepEqual(read(['--to', 'a', '--to'], { valued: ['to'], twiceFirst: true }), { ok: false, message: 'twice to to' })
})

test('bare flags, given alone, and with = as unknown or as taking no value', () => {
  const got = read(['--wait', 'x'], { valued: ['to'], bare: ['wait'] })
  assert.ok(!('ok' in got) && got.flags.has('wait') && got.words[0] === 'x')
  assert.deepEqual(read(['--wait', '--wait'], { valued: [], bare: ['wait'] }), { ok: false, message: 'twice wait wait' })
  assert.deepEqual(read(['--wait=1'], { valued: [], bare: ['wait'] }), { ok: false, message: 'unknown wait' })
  assert.deepEqual(read(['--wait=1'], { valued: [], bare: ['wait'], bareTakesNoValue: true }), { ok: false, message: 'takes none wait' })
})

test('flags counted under one key, and keys given more than once', () => {
  assert.deepEqual(read(['--to', 'a', '--name', 'b'], { valued: ['to', 'name'], key: { to: 'name' } }), { ok: false, message: 'twice name name' })
  const many = read(['--to', 'a', '--name', 'b'], { valued: ['to', 'name'], key: { to: 'name' }, many: ['name'] })
  assert.ok(!('ok' in many))
  assert.deepEqual(many.values, { name: ['a', 'b'] })
})
