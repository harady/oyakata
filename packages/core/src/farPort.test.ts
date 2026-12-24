import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addressHere, farPortOf } from './farPort.ts'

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

test('it keeps its name and its path, by the port here', () => {
  assert.equal(addressHere('http://localhost:3000/a?b=1#c', 3001), 'http://localhost:3001/a?b=1#c')
  assert.equal(addressHere('https://localhost/', 8443), 'https://localhost:8443/')
  assert.equal(addressHere('http://127.0.0.1:3000/', 3000), 'http://127.0.0.1:3000/')
  assert.equal(addressHere('http://127.0.1.1:3000/', 3000), 'http://127.0.0.1:3000/')
  assert.equal(addressHere('http://app.localhost:3000/', 3001), 'http://app.localhost:3001/')
  for (const host of ['[::1]', '0.0.0.0', '[::]']) assert.equal(addressHere(`http://${host}:3000/x`, 3000), 'http://localhost:3000/x')
})
