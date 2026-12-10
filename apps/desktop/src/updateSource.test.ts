import assert from 'node:assert/strict'
import { test } from 'node:test'
import { githubStandIn } from './main/updateSource.ts'

test('a stand-in for GitHub on this computer is asked instead', () => {
  assert.deepEqual(githubStandIn('http://127.0.0.1:8123'), { host: '127.0.0.1:8123', protocol: 'http' })
  assert.deepEqual(githubStandIn('http://localhost:8123/'), { host: 'localhost:8123', protocol: 'http' })
  assert.deepEqual(githubStandIn('https://[::1]:9443'), { host: '[::1]:9443', protocol: 'https' })
})

test('unset, unreadable or elsewhere, GitHub itself is asked', () => {
  assert.equal(githubStandIn(undefined), null)
  assert.equal(githubStandIn(''), null)
  assert.equal(githubStandIn('127.0.0.1:8123'), null)
  assert.equal(githubStandIn('http://example.com:8123'), null)
  assert.equal(githubStandIn('http://127.0.0.1.example.com'), null)
  assert.equal(githubStandIn('file:///C:/releases'), null)
})
