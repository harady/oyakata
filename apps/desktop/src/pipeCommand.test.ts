import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { powershellLine } from '@oyakata/core'
import { wordsCommand } from './main/pipeCommand.ts'

// As npm writes it for a package's command: a script run by Node.
const NODE_SHIM = '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\agent\\cli.js" %*\r\n'

test('on Windows, only a program Windows starts itself is started without the shell', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-pipe-command-'))
  try {
    for (const name of ['agent.exe', 'tool.com', 'script.ps1', 'run.py', 'node.cmd']) writeFileSync(join(dir, name), '')
    writeFileSync(join(dir, 'shim.cmd'), NODE_SHIM)
    // In lower case, so the paths found are spelled as written here.
    const env = { PATH: dir, PATHEXT: '.com;.exe;.bat;.cmd;.py' }
    const start = (...words: string[]) => wordsCommand(words, env, 'win32')
    // Programs: started as they are, found on PATH or named by their path.
    assert.deepEqual(start('agent', '--fast'), { file: join(dir, 'agent.exe'), args: ['--fast'] })
    assert.deepEqual(start(join(dir, 'tool.com')), { file: join(dir, 'tool.com'), args: [] })
    // A PowerShell script named by its path, or a file PATHEXT finds that runs by what opens it:
    // left to the shell, which ran them before.
    assert.throws(() => start(join(dir, 'script.ps1')), /cannot be started without a shell/)
    assert.throws(() => start('run'), /cannot be started without a shell/)
    // npm's command file runs its script with Node: one that is not a program itself is left too.
    assert.throws(() => start('shim'), /cannot be started without a shell/)
    assert.throws(() => start('missing'), /was not found/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('on macOS and Linux, what is found is started as it is', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-pipe-command-'))
  try {
    writeFileSync(join(dir, 'agent'), '#!/bin/sh\n')
    assert.deepEqual(wordsCommand([join(dir, 'agent'), 'x'], {}, 'linux'), { file: join(dir, 'agent'), args: ['x'] })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Windows PowerShell starts a program in a folder with a space, with what follows it', { skip: process.platform !== 'win32' }, () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'oyakata-quoted-')), 'my tools')
  mkdirSync(dir)
  const program = join(dir, 'agent.cmd')
  writeFileSync(program, '@echo started %*\r\n')
  const run = (line: string) => spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-Command', `try { ${line} } finally { }`], { encoding: 'utf8', windowsHide: true, timeout: 60_000 })
  assert.equal(run(powershellLine(`"${program}" --model x`)).stdout.trim(), 'started --model x')
})
