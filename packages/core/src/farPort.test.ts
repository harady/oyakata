import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addressHere, farPortOf, returnPortOf } from './farPort.ts'

test('an address of a machine over SSH is told from any other', () => {
  const there = 'ssh://box/home/me/app'
  for (const [address, port] of [
    ['http://localhost:3000/', 3000], ['http://127.0.0.1:5173/a?b#c', 5173], ['http://[::1]:8080', 8080], ['http://0.0.0.0:8000/', 8000], ['http://[::]:8000/', 8000],
    ['https://app.localhost:4443', 4443], ['http://localhost', 80], ['https://localhost/', 443], ['HTTP://LOCALHOST:3000', 3000],
  ] as const) assert.deepEqual(farPortOf(address, there), { machine: 'box', port }, address)
  for (const address of ['https://example.com:3000', 'http://localhost.example.com:3000', 'http://192.168.0.2:3000', 'file:///C:/x.html', 'ftp://localhost:21', 'localhost:3000', '', 'http://127.0.0.1.example.com:80/']) {
    assert.equal(farPortOf(address, there), null, address)
  }
  for (const cwd of ['C:\\work', '/home/me', 'wsl://Ubuntu/home/me', '', 'ftp://box/x']) assert.equal(farPortOf('http://localhost:3000', cwd), null, cwd)
  assert.deepEqual(farPortOf('http://localhost:3000', 'ssh://me%40pc/C:/Users/me'), { machine: 'me@pc', port: 3000 })
})

test('a page to sign in at tells where on that machine the browser is sent back to', () => {
  const there = 'ssh://box/home/me'
  const page = (back: string, more = '') => `https://sign-in.example.com/authorize?client_id=a&redirect_uri=${encodeURIComponent(back)}${more}`
  assert.deepEqual(returnPortOf(page('http://localhost:1455/auth/callback'), there), { machine: 'box', port: 1455 })
  assert.deepEqual(returnPortOf(page('http://127.0.0.1:8085'), there), { machine: 'box', port: 8085 })
  for (const back of ['https://example.com/back', 'https://localhost:1455/', 'http://localhost/', 'http://localhost:1023/', 'http://192.168.0.2:1455/', 'app://back', 'x', '']) assert.equal(returnPortOf(page(back), there), null, back)
  // Which of two it takes is the page's to say.
  assert.equal(returnPortOf(page('http://localhost:1455/', '&redirect_uri=http%3A%2F%2Flocalhost%3A1456'), there), null)
  assert.equal(returnPortOf('https://sign-in.example.com/', there), null)
  // A page served there is led to itself.
  assert.equal(returnPortOf(`http://localhost:3000/?redirect_uri=${encodeURIComponent('http://localhost:1455/')}`, there), null)
  for (const cwd of ['C:\\work', 'wsl://Ubuntu/home/me']) assert.equal(returnPortOf(page('http://localhost:1455/'), cwd), null, cwd)
})

test('it keeps its name and its path, by the port here', () => {
  assert.equal(addressHere('http://localhost:3000/a?b=1#c', 3001), 'http://localhost:3001/a?b=1#c')
  assert.equal(addressHere('https://localhost/', 8443), 'https://localhost:8443/')
  assert.equal(addressHere('http://127.0.0.1:3000/', 3000), 'http://127.0.0.1:3000/')
  assert.equal(addressHere('http://127.0.1.1:3000/', 3000), 'http://127.0.0.1:3000/')
  assert.equal(addressHere('http://app.localhost:3000/', 3001), 'http://app.localhost:3001/')
  for (const host of ['[::1]', '0.0.0.0', '[::]']) assert.equal(addressHere(`http://${host}:3000/x`, 3000), 'http://localhost:3000/x')
})
