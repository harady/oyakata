import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanEnvText, createInitialState, envFromDotenv, parseEnvLines, setVendorEnv, unusedEnvLines } from './index.ts'

test('a pasted .env file becomes plain lines: no export, no quotes around a value, no comment after it', () => {
  const file = [
    '# proxy', '', 'export HTTPS_PROXY="http://proxy:8080"', "NAME='two words'  # said so", 'PLAIN = value # note', 'HASH=a#b', 'QUOTED_HASH="a # b"',
    'EMPTY=', 'ALSO_EMPTY=""', 'ONLY_COMMENT= # none', 'JSON={"a": "b"}', 'REF=$HOME/x', "INNER=it's", 'PATHS="C:\\tools"', 'BACK=`x y`',
  ].join('\r\n')
  const { text, leftOut } = envFromDotenv(file)
  assert.deepEqual(leftOut, [])
  assert.equal(text.split('\n')[0], '# proxy')
  assert.deepEqual(parseEnvLines(text), {
    HTTPS_PROXY: 'http://proxy:8080', NAME: 'two words', PLAIN: 'value', HASH: 'a#b', QUOTED_HASH: 'a # b',
    EMPTY: '', ALSO_EMPTY: '', ONLY_COMMENT: '', JSON: '{"a": "b"}', REF: '$HOME/x', INNER: "it's", PATHS: 'C:\\tools', BACK: 'x y',
  })
  // Pasted again, the lines stay as they are, but for a value with ` #` in it, which only quotes can keep.
  const plain = text.split('\n').filter((l) => !l.startsWith('QUOTED_HASH')).join('\n')
  assert.equal(envFromDotenv(plain).text, plain)
})

test('a value a line cannot hold is left out whole and named, never cut', () => {
  const { text, leftOut } = envFromDotenv('A=1\nCERT="-----BEGIN\nabc=\n-----END"\nB=2\nBREAK="one\\ntwo"\nSPACE=" x "\nRAW=\'one\\ntwo\'')
  assert.deepEqual(leftOut, ['CERT', 'BREAK', 'SPACE'])
  assert.equal(text, 'A=1\nB=2\nRAW=one\\ntwo')
  // A quote that never closes, or with more after it, is part of the value.
  assert.deepEqual(envFromDotenv('A="open\nB=2\nC="a" b'), { text: 'A="open\nB=2\nC="a" b', leftOut: [] })
})

test('quotes saved earlier are still part of the value when it is read', () => {
  assert.deepEqual(parseEnvLines('A="x"\nexport B=1'), { A: '"x"' })
})

test('the lines that set nothing are told by their number', () => {
  assert.deepEqual(unusedEnvLines('\nA=1\n# note\nno pair\nMY-NAME=x\nOYAKATA_X=1\nLONG=' + 'x'.repeat(4097)), { notPairs: [4, 5], ownNames: [6], longValues: [7] })
  assert.deepEqual(unusedEnvLines(''), { notPairs: [], ownNames: [], longValues: [] })
  const many = Array.from({ length: 70 }, (_, i) => `V${i}=1`).join('\n')
  assert.equal(unusedEnvLines(many).pastEnd, 65)
  assert.equal(Object.keys(parseEnvLines(many)).length, 64)
})

test('a text too long to keep loses whole lines, not half a value', () => {
  const long = `A=${'x'.repeat(4000)}\nB=${'y'.repeat(4000)}\nC=${'z'.repeat(4000)}`
  assert.equal(cleanEnvText(long), long.slice(0, long.indexOf('\nC=')))
  assert.equal(unusedEnvLines(long).pastEnd, 3)
  assert.equal(setVendorEnv(createInitialState(), 'claude', long).settings?.agentEnv?.claude, cleanEnvText(long))
})
