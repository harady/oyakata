import assert from 'node:assert/strict'
import { test } from 'node:test'
import { browserSite } from './browserSite.ts'

const key = (address: string) => browserSite(address)?.key

test('pages of one site are the same, however the address is written', () => {
  const site = key('https://docs.example.com/a')
  for (const same of ['https://docs.example.com/b?x=1#y', 'https://DOCS.Example.COM/', 'https://docs.example.com./', 'https://docs.example.com:443/', 'https://www.docs.example.com/'])
    assert.equal(key(same), site, same)
  assert.equal(key('blob:https://docs.example.com/0a1b'), site)
})

test('another name, scheme or port is another site', () => {
  const site = key('https://example.com/')
  for (const other of [
    'https://shop.example.com/', 'http://example.com/', 'https://example.com:8443/', 'https://example.com.evil.test/',
    'https://evil.test/example.com', 'https://example.com@evil.test/', 'https://evil.test\\@example.com/', 'https://www.com/',
  ]) {
    assert.ok(key(other), other)
    assert.notEqual(key(other), site, other)
  }
})

test('a name in other scripts is shown as it is sent, so it cannot pass for another', () => {
  // The first letter is a Cyrillic one.
  const site = browserSite('https://\u0430pple.com/')
  assert.match(site!.name, /^xn--/)
  assert.notEqual(site!.key, key('https://apple.com/'))
})

test('the pages of this computer are one, whatever the port', () => {
  for (const local of ['http://localhost:3000/', 'https://localhost:8443/', 'http://app.localhost/', 'http://127.0.0.1:5173/x', 'http://127.1/', 'http://2130706433/', 'http://[::1]:80/', 'http://localhost./'])
    assert.equal(browserSite(local)?.local, true, local)
  for (const not of ['http://localhost.evil.test/', 'http://127.0.0.1.evil.test/', 'http://192.168.1.2/', 'http://notlocalhost/'])
    assert.equal(browserSite(not)?.local, false, not)
})

test('what is no web site has none', () => {
  for (const none of ['about:blank', 'data:text/html,hi', 'file:///C:/a.html', 'javascript:1', 'chrome://gpu', 'blob:null/0a1b', '', 'example.com'])
    assert.equal(browserSite(none), null, none)
})

test('an address with no lock says so by its scheme', () => {
  assert.equal(browserSite('http://example.com/')?.name, 'http://example.com')
  assert.equal(browserSite('https://www.example.com:8443/')?.name, 'www.example.com:8443')
})
