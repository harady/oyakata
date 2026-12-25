import assert from 'node:assert/strict'
import { test } from 'node:test'
import { proxyOfRule } from './main/netRoute.ts'

test('the proxy of the first way Node can take, from what Electron says of an address', () => {
  assert.equal(proxyOfRule('DIRECT'), null)
  assert.equal(proxyOfRule('PROXY proxy.example:8080'), 'http://proxy.example:8080')
  assert.equal(proxyOfRule('PROXY proxy.example:8080; DIRECT'), 'http://proxy.example:8080')
  assert.equal(proxyOfRule('HTTPS secure.example:443'), 'https://secure.example:443')
  // A SOCKS proxy is passed over for the next way; with none left, directly.
  assert.equal(proxyOfRule('SOCKS5 socks.example:1080; PROXY proxy.example:3128'), 'http://proxy.example:3128')
  assert.equal(proxyOfRule('SOCKS5 socks.example:1080'), null)
  assert.equal(proxyOfRule(''), null)
})
