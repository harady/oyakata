import assert from 'node:assert/strict'
import { test } from 'node:test'
import { githubStandIn, updateChannelFile } from './main/updateSource.ts'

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

test('Windows on Arm reads its own update file; every other build reads the one electron-updater picks', () => {
  assert.deepEqual(updateChannelFile('win32', 'arm64'), { channel: 'latest-arm64' })
  assert.deepEqual(updateChannelFile('win32', 'x64'), {})
  assert.deepEqual(updateChannelFile('darwin', 'arm64'), {})
  assert.deepEqual(updateChannelFile('linux', 'arm64'), {})
})
