// On Linux, quitting asks first about a shell that runs something and an agent whose output says it
// works, not about an idle shell or an agent that waits (see quitBusy.ts).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { processHasChild, runningBeyondHooks } from './main/quitBusy.ts'

const vendors: Record<string, string> = { busyShell: 'shell', idleShell: 'shell', farShell: 'shell', printing: 'aider', waiting: 'aider', hooked: 'claude' }
const statuses: Record<string, { status: string; source: string }> = {
  busyShell: { status: 'running', source: 'activity' },
  idleShell: { status: 'running', source: 'activity' },
  farShell: { status: 'running', source: 'activity' },
  printing: { status: 'working', source: 'activity' },
  waiting: { status: 'quiet', source: 'activity' },
  hooked: { status: 'working', source: 'hooks' },
}

test('a shell running a command and an agent that prints are counted; an idle shell, a waiting agent and one on another machine are not', () => {
  const found = runningBeyondHooks({
    terminals: [
      { id: 'busyShell', pid: 1 },
      { id: 'idleShell', pid: 2 },
      { id: 'farShell', pid: 1, machine: 'ssh:pc' },
      { id: 'printing', pid: 3 },
      { id: 'waiting', pid: 4 },
      // Counted by its hooks already, by the page and the app.
      { id: 'hooked', pid: 1 },
    ],
    vendorOf: (id) => vendors[id],
    statusOf: (id) => statuses[id],
    hasChild: (pid) => pid === 1,
  })
  assert.deepEqual(found, ['busyShell', 'printing'])
})

test('a child is found in the list of children, or else in each process’s parent', () => {
  const proc = mkdtempSync(join(tmpdir(), 'oyakata-proc-'))
  const put = (path: string, text: string) => {
    mkdirSync(join(proc, path, '..'), { recursive: true })
    writeFileSync(join(proc, path), text)
  }
  put('10/task/10/children', '11 ')
  put('20/task/20/children', '')
  assert.equal(processHasChild(10, proc), true)
  assert.equal(processHasChild(20, proc), false)
  // A kernel without the children file: the parent in each stat, after a name with spaces and parentheses.
  put('30/stat', '30 (bash) S 1 30 30 0')
  put('31/stat', '31 (my (odd) tool) S 30 30 30 0')
  put('40/stat', '40 (sh) S 1 40 40 0')
  assert.equal(processHasChild(30, proc), true)
  assert.equal(processHasChild(40, proc), false)
  assert.equal(processHasChild(99, join(proc, 'none')), false)
})
