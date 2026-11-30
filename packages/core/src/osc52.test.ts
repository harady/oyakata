import { test } from 'node:test'
import assert from 'node:assert/strict'
import { osc52Text } from './osc52.ts'

const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64')

test('an OSC 52 write gives its text, to the clipboard whatever it names', () => {
  assert.equal(osc52Text(`c;${b64('hello')}`), 'hello')
  assert.equal(osc52Text(`;${b64('no clipboard named')}`), 'no clipboard named')
  assert.equal(osc52Text(`p;${b64('primary')}`), 'primary')
  assert.equal(osc52Text(`c;${b64('日本語と 😀\nもう一行')}`), '日本語と 😀\nもう一行')
})

test('a request to read the clipboard, and anything else that is not a text to write, gives none', () => {
  assert.equal(osc52Text('c;?'), null)
  assert.equal(osc52Text('c;'), null)
  assert.equal(osc52Text('nothing'), null)
  assert.equal(osc52Text('c;not base64!'), null)
  assert.equal(osc52Text('x;aGVsbG8='), null)
  // Bytes that are not UTF-8 text.
  assert.equal(osc52Text(`c;${Buffer.from([0xff, 0xfe, 0xfd]).toString('base64')}`), null)
  // One too long is passed over.
  assert.equal(osc52Text(`c;${b64('a'.repeat(100))}`, 16), null)
})
