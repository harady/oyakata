import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installWindowsLauncher, LAUNCHER_MISSING_SCRIPT } from './shared/windowsLauncher.ts'

/** A data folder's `cli`, and a built launcher beside it (or not). */
function folders(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), 'oyakata-launcher-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'cli')
  mkdirSync(dir)
  const built = join(root, 'oyakata.exe')
  const has = (name: string) => existsSync(join(dir, name))
  const read = (name: string) => readFileSync(join(dir, name), 'utf8')
  return { dir, built, has, read }
}

test('the program is put in place, and an earlier version’s batch file goes', (t) => {
  const { dir, built, has, read } = folders(t)
  writeFileSync(join(dir, 'oyakata.cmd'), '@echo off %*')
  writeFileSync(join(dir, 'oyakata.ps1'), LAUNCHER_MISSING_SCRIPT)
  writeFileSync(built, 'program 2')
  assert.equal(installWindowsLauncher(dir, built), true)
  assert.equal(read('oyakata.exe'), 'program 2')
  // No script either: PowerShell would run it before the program.
  assert.deepEqual([has('oyakata.cmd'), has('oyakata.ps1'), has('oyakata.exe.new')], [false, false, false])
})

test('where the program cannot be put the first time, no batch file stands in, and PowerShell is told why', (t) => {
  const { dir, built, has, read } = folders(t)
  assert.equal(installWindowsLauncher(dir, built), false)
  assert.deepEqual([has('oyakata.cmd'), has('oyakata.exe')], [false, false])
  assert.equal(read('oyakata.ps1'), LAUNCHER_MISSING_SCRIPT)
  // It passes nothing on.
  assert.doesNotMatch(LAUNCHER_MISSING_SCRIPT, /\$args|@args|%\*/)
})

test('an update from a version with only the batch file takes it away even when the program cannot be put', (t) => {
  const { dir, built, has } = folders(t)
  writeFileSync(join(dir, 'oyakata.cmd'), '@echo off %*')
  // Something in the way of writing it.
  writeFileSync(built, 'program 2')
  mkdirSync(join(dir, 'oyakata.exe.new'))
  assert.equal(installWindowsLauncher(dir, built), false)
  assert.deepEqual([has('oyakata.cmd'), has('oyakata.exe'), has('oyakata.ps1')], [false, false, true])
})

test('a program already there stays when it cannot be written over', (t) => {
  const { dir, built, has, read } = folders(t)
  writeFileSync(join(dir, 'oyakata.exe'), 'program 1')
  writeFileSync(built, 'program 2')
  mkdirSync(join(dir, 'oyakata.exe.new'))
  assert.equal(installWindowsLauncher(dir, built), true)
  assert.equal(read('oyakata.exe'), 'program 1')
  assert.equal(has('oyakata.ps1'), false)
})
