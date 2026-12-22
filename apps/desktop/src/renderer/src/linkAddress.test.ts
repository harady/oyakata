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

test('a long domain is never cut, and with a short path nothing is shown twice', () => {
  const host = `${'sub.'.repeat(25)}example.com`
  assert.equal(shownLinkAddress(`https://${host}/a/b`), `https://${host}/a/b`)
  const longer = `https://${host}/${'p/'.repeat(80)}`
  assert.ok(shownLinkAddress(longer).startsWith(`https://${host}`))
  // The shown address is never longer than the address itself.
  for (let n = 0; n < 60; n++) {
    const url = `https://${host}/${'x'.repeat(n)}`
    const shown = shownLinkAddress(url)
    assert.ok(shown.length <= url.length, `${n}`)
    if (shown !== url) assert.equal(shown.split('…').length, 2)
  }
})

test('it never cuts an emoji in half', () => {
  const url = `https://example.com/${'😀'.repeat(120)}`
  const shown = shownLinkAddress(url)
  assert.ok(shown.includes('…'))
  assert.equal(shown, Array.from(shown).join(''))
  assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(shown))
})
