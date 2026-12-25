import { test } from 'node:test'
import assert from 'node:assert/strict'
import { WEB_ADDRESS, webAddressEnd } from './index.ts'

// The text around an address, which is between the bars.
const sentences = [
  '先に|http://localhost:3000|を開いてください',
  '请访问|http://localhost:3000|查看效果',
  '次に|http://localhost:5173/app|で確認',
  '（|https://example.com/docs|）です',
  '「|https://example.com/docs|」、次',
  '|https://example.com/docs|。次に',
  '|https://example.com/a/|を見て',
  '|https://example.com|を見て',
  // Such letters within an address, and right after a sign of a query.
  '|https://example.com/wiki/日本| です',
  '|https://example.com/wiki/C言語| です',
  '|https://example.com/wiki/レオナルド・ダ・ヴィンチ| です',
  '|https://example.com/wiki/いらすとや| です',
  '|https://example.com/a|・次',
  '|https://example.com/wiki/日本|・https://example.com/b',
  '|https://example.com/search?q=あい&n=1| です',
  '|https://日本語.example/a| です',
  '|https://example.com/%E3%81%82/b| です',
  '|https://example.com/docs?a=1&b=2#c| です',
]

test('an address ends where Chinese or Japanese text goes on after it', () => {
  for (const said of sentences) {
    const [before, address, after] = said.split('|') as [string, string, string]
    const text = before + address + after
    assert.equal(WEB_ADDRESS.exec(text)?.[0], address, text)
    const glued = /^\S+/.exec(address + after)![0]
    assert.equal(glued.slice(0, webAddressEnd(glued)), address, text)
  }
})

test('other addresses are as before, and what is not one is left whole', () => {
  for (const [text, address] of [
    ['see https://example.com/a.', 'https://example.com/a'], ['(https://example.com/a)', 'https://example.com/a'],
    ['HTTPS://EXAMPLE.COM/A', 'HTTPS://EXAMPLE.COM/A'], ["'https://example.com/~me/a-b_c'", 'https://example.com/~me/a-b_c'],
  ] as const) assert.equal(WEB_ADDRESS.exec(text)?.[0], address)
  for (const text of ['me@example.comを', 'www.example.comを', 'https://を']) assert.equal(webAddressEnd(text), text.length)
})

test('a very long address is read quickly', () => {
  const began = performance.now()
  for (const text of ['https://' + 'a'.repeat(50_000) + 'を', 'https://a:1/' + '日'.repeat(50_000), 'https://' + '1:'.repeat(5_000) + '日']) {
    WEB_ADDRESS.exec(text)
    webAddressEnd(text)
  }
  assert.ok(performance.now() - began < 2_000, String(performance.now() - began))
})
