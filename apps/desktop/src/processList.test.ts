import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
// @ts-expect-error The checks' scripts are plain JavaScript.
import { parsePs, PS_ARGS } from '../e2e/processList.mjs'

test('processes are read with the time since they started', () => {
  const printed = [
    '    1     0 12-03:04:05 Ss   /sbin/launchd',
    '  410     1    01:02:03 S    /usr/bin/node run.mjs --dir /tmp/a folder',
    '  411   410       00:07 R+   ps -ww',
    '',
  ].join('\n')
  assert.deepEqual(parsePs(printed), [
    { pid: 1, ppid: 0, age: 12 * 86400 + 3 * 3600 + 4 * 60 + 5, cmd: '/sbin/launchd' },
    { pid: 410, ppid: 1, age: 3723, cmd: '/usr/bin/node run.mjs --dir /tmp/a folder' },
    { pid: 411, ppid: 410, age: 7, cmd: 'ps -ww' },
  ])
})

test('a process that has ended is not listed', () => {
  assert.deepEqual(parsePs('  500   410       00:01 Z    (node)\n'), [])
})

test("this system's ps answers what it is asked", { skip: process.platform === 'win32' }, () => {
  const out = spawnSync('ps', PS_ARGS, { encoding: 'utf8' })
  assert.equal(out.status, 0, out.stderr)
  assert.ok(parsePs(out.stdout).some((p: { pid: number }) => p.pid === process.pid))
})
