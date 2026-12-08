import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { canStart } from './main/hiddenRun.ts'

test('on macOS and Linux, a program is here when a folder of PATH has it as a file to run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-can-start-'))
  const was = process.cwd()
  try {
    // Folders named from here, so the check runs the same on Windows (whose paths have a colon).
    process.chdir(dir)
    mkdirSync('bin')
    writeFileSync(join('bin', 'agent'), '#!/bin/sh\n')
    chmodSync(join('bin', 'agent'), 0o755)
    mkdirSync(join('bin', 'folder'))
    const path = '/no/such/folder::bin'
    assert.equal(canStart('agent models', 'linux', path), true)
    assert.equal(canStart('  agent', 'darwin', path), true)
    assert.equal(canStart('agent-not-installed-here models', 'linux', path), false)
    // A folder is not a program; nor is anything with no PATH.
    assert.equal(canStart('folder', 'linux', path), false)
    assert.equal(canStart('agent', 'linux', ''), false)
    // A path is looked at as written, quoted or not.
    assert.equal(canStart('bin/agent --version', 'linux', ''), true)
    assert.equal(canStart('"bin/agent" --version', 'linux', ''), true)
    assert.equal(canStart('bin/nothing', 'linux', path), false)
    assert.equal(canStart('', 'linux', path), false)
  } finally {
    process.chdir(was)
    rmSync(dir, { recursive: true, force: true })
  }
})

// Only on Windows: it finds `agent.cmd` for `.CMD`, as its file system takes names in either case.
test('on Windows, only a file the shell can run counts: a script or a shim with no ending is not started', { skip: process.platform !== 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-can-start-win-'))
  try {
    for (const name of ['agent.cmd', 'agent.ps1', 'tool', 'tool.cmd', 'plain.ps1', 'bare']) writeFileSync(join(dir, name), '')
    const ext = '.COM;.EXE;.BAT;.CMD'
    const can = (line: string) => canStart(line, 'win32', dir, ext)
    assert.equal(can('agent --version'), true)
    assert.equal(can('tool --version'), true)
    assert.equal(can(`"${join(dir, 'agent.cmd')}" --version`), true)
    assert.equal(can(`"${join(dir, 'tool')}" --version`), true)
    assert.equal(can('agent.ps1 --version'), false)
    assert.equal(can(`"${join(dir, 'plain.ps1')}" --version`), false)
    assert.equal(can('bare'), false)
    assert.equal(can(`"${join(dir, 'bare')}"`), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
