import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isBrowserPartition } from './shared/browserProfile.ts'
import { computerPartition, computerPartitionOrigin, computerRequestAllowed } from './shared/otherComputer.ts'

test("a computer's partition says its one address, and is not one of the browser's", () => {
  const partition = computerPartition('https_desk.example.ts.net_443')
  assert.equal(computerPartitionOrigin(partition), 'https://desk.example.ts.net')
  assert.equal(isBrowserPartition(partition), false)
  for (const other of ['persist:oyakata-browser', 'persist:oyakata-computer-', 'persist:oyakata-computer-x', undefined]) assert.equal(computerPartitionOrigin(other), null)
})

test('only that address is reached', () => {
  const home = 'https://desk.example.ts.net'
  for (const url of [`${home}/api/events`, 'wss://desk.example.ts.net/ws', 'data:image/png;base64,AA', `blob:${home}/1`]) assert.equal(computerRequestAllowed(home, url), true, url)
  for (const url of ['https://elsewhere.example/', 'http://desk.example.ts.net/', 'https://desk.example.ts.net:8443/', 'https://desk.example.ts.net.evil.example/', 'file:///c:/x', 'about:blank', 'nonsense']) assert.equal(computerRequestAllowed(home, url), false, url)
})
