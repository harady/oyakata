import assert from 'node:assert/strict'
import { test } from 'node:test'
import { proxyFromEnv } from './main/proxyFromEnv.ts'

test('no proxy is named: nothing is set', () => {
  assert.equal(proxyFromEnv({}), null)
  assert.equal(proxyFromEnv({ HTTPS_PROXY: '  ' }), null)
})

test('HTTPS_PROXY comes first, then HTTP_PROXY, then ALL_PROXY; lower case names count too', () => {
  assert.equal(proxyFromEnv({ HTTPS_PROXY: 'http://a:1', HTTP_PROXY: 'http://b:2' })?.server, 'http://a:1')
  assert.equal(proxyFromEnv({ HTTP_PROXY: 'http://b:2', ALL_PROXY: 'http://c:3' })?.server, 'http://b:2')
  assert.equal(proxyFromEnv({ all_proxy: 'socks5://c:3' })?.server, 'socks5://c:3')
  assert.equal(proxyFromEnv({ https_proxy: 'http://d:4' })?.server, 'http://d:4')
})

test('an address without a scheme is taken as http, and a path is dropped', () => {
  assert.equal(proxyFromEnv({ HTTPS_PROXY: 'proxy.corp.example:8080' })?.server, 'http://proxy.corp.example:8080')
  assert.equal(proxyFromEnv({ HTTPS_PROXY: 'http://proxy.corp.example:8080/' })?.server, 'http://proxy.corp.example:8080')
})

test('a sign-in in the address is kept apart from the server', () => {
  const p = proxyFromEnv({ HTTPS_PROXY: 'http://me%40corp:p%3Ass@proxy.example:8080' })
  assert.equal(p?.server, 'http://proxy.example:8080')
  assert.deepEqual(p?.login, { username: 'me@corp', password: 'p:ss' })
  assert.equal(proxyFromEnv({ HTTPS_PROXY: 'http://proxy.example:8080' })?.login, null)
})

test('NO_PROXY becomes the bypass list', () => {
  assert.equal(proxyFromEnv({ HTTPS_PROXY: 'http://a:1', NO_PROXY: 'localhost, .corp.example,10.0.0.0/8,,' })?.bypass, 'localhost;.corp.example;10.0.0.0/8')
  assert.equal(proxyFromEnv({ HTTPS_PROXY: 'http://a:1' })?.bypass, '')
})

test('an address that cannot be read, or is not a proxy scheme, is ignored', () => {
  assert.equal(proxyFromEnv({ HTTPS_PROXY: 'http://' }), null)
  assert.equal(proxyFromEnv({ HTTPS_PROXY: 'ftp://a:1' }), null)
  assert.equal(proxyFromEnv({ HTTPS_PROXY: '://' }), null)
})
