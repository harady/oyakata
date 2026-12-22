import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shownLinkAddress } from './linkAddress.ts'

test('a short address is shown whole', () => {
  assert.equal(shownLinkAddress('https://example.com/docs'), 'https://example.com/docs')
})

test('a long address keeps its domain and its end, and leaves out the middle', () => {
  const long = `https://example.com/${'a'.repeat(200)}/end.html?x=1`
  const shown = shownLinkAddress(long)
  assert.ok(shown.startsWith('https://example.com/'))
  assert.ok(shown.endsWith('/end.html?x=1'))
  assert.ok(shown.includes('…'))
  assert.ok(shown.length <= 81)
})

test('a long domain is never cut', () => {
  const host = `${'sub.'.repeat(25)}example.com`
  const shown = shownLinkAddress(`https://${host}/${'p/'.repeat(80)}`)
  assert.ok(shown.startsWith(`https://${host}`))
})
