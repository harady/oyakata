import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isLocalHost, phoneHostAllowed } from './index.ts'

test('only names of this computer itself are local', () => {
  for (const host of ['127.0.0.1', '127.0.0.1:5000', 'localhost:5000', 'LocalHost', '[::1]:5000']) assert.equal(isLocalHost(host), true, host)
  for (const host of [undefined, '', 'attacker.example:5000', '127.0.0.1.attacker.example', 'localhost.attacker.example', 'attacker.example@127.0.0.1', '192.168.1.20:5000']) {
    assert.equal(isLocalHost(host), false, String(host))
  }
})

test('the phone page also answers to the name this computer has in the tailnet', () => {
  assert.equal(phoneHostAllowed('127.0.0.1:5000', null), true)
  assert.equal(phoneHostAllowed('desk.tail1234.ts.net', null), true)
  assert.equal(phoneHostAllowed('Desk.Tail1234.TS.net:8443', null), true)
  assert.equal(phoneHostAllowed('desk.vpn.example:443', 'desk.vpn.example'), true)
  for (const host of [undefined, 'attacker.example', 'desk.ts.net.attacker.example', 'ts.net', 'attackerts.net', 'other.vpn.example']) {
    assert.equal(phoneHostAllowed(host, 'desk.vpn.example'), false, String(host))
  }
})
