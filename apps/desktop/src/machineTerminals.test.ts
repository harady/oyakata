// The terminals another machine's host says it runs (src/main/machineTerminals.ts).

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { terminalsOn } from './main/machineTerminals.ts'

test('a session kept somewhere else is not taken for one of the machine', () => {
  const sessions = [
    { id: 'there', cwd: 'ssh://box/home/me/app' },
    { id: 'here', cwd: process.platform === 'win32' ? 'C:\\work\\app' : '/work/app' },
    { id: 'other', cwd: 'wsl://Ubuntu/home/me/app' },
    { id: 'odd', cwd: 'other://x/y' },
  ]
  const said = ['there', 'here', 'other', 'odd', 'removed'].map((id, i) => ({ id, pid: i + 1, agentEnded: false }))
  const ids = (machine: string) => terminalsOn(machine, said, sessions).map((t) => t.id)
  assert.deepEqual(ids('ssh:box'), ['there', 'odd', 'removed'])
  assert.deepEqual(ids('SSH:Box'), ['there', 'odd', 'removed'])
  assert.deepEqual(ids('wsl:Ubuntu'), ['other', 'odd', 'removed'])
  assert.deepEqual(terminalsOn('ssh:box', said, []), said)
})
