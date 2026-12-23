import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { powershellLine } from '@oyakata/core'
import { pipeCommand, wordsCommand } from './main/pipeCommand.ts'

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

test('a command file written by hand runs as it is, with all it is given', { skip: process.platform !== 'win32' }, () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'oyakata-by-hand-')), 'my & tools')
  mkdirSync(dir)
  writeFileSync(join(dir, 'show.mjs'), 'process.stdout.write(JSON.stringify([process.env.CLAUDE_CONFIG_DIR, process.cwd(), ...process.argv.slice(2)])); process.stdin.on("data", (d) => process.stdout.write(d)).on("end", () => process.exit(7))')
  writeFileSync(join(dir, 'setup.js'), 'process.stdout.write("the wrong one")')
  const program = join(dir, 'agent.cmd')
  writeFileSync(program, `@echo off\r\nrem node "%~dp0\\setup.js" %*\r\nif 1==1 (\r\n  set CLAUDE_CONFIG_DIR=D:\\work\r\n  "${process.execPath}" "%~dp0\\show.mjs" %*\r\n)\r\n`)
  const start = (args: string[], cwd = dir) => pipeCommand(`"${program}"`, process.env, { args, cwd })
  const given = ['--settings', 'C:\\a b\\s.json', '', 'x & y | <z> (1)', 'C:\\a b\\', 'model[1m]', '日本 é', 'x!y', '*']
  const { file, args } = start(given)
  const r = spawnSync(file, args, { cwd: dir, input: '\nline', encoding: 'utf8', windowsHide: true, timeout: 30_000 })
  assert.deepEqual(JSON.parse(r.stdout.split('\n')[0]!), ['D:\\work', dir, ...given])
  assert.deepEqual([r.stdout.split('\n')[1], r.status], ['line', 7])
  // With a quote in a word, when no sign is anywhere: not in the file's own path either.
  const plain = join(mkdtempSync(join(tmpdir(), 'oyakata-by-hand-')), 'agent.cmd')
  writeFileSync(plain, `@echo off\r\nset A=1\r\n"${process.execPath}" "${join(dir, 'show.mjs')}" %*\r\n`)
  const quotes = ['{"a":"b c"}', 'a"b', 'x y', '']
  const other = pipeCommand(`"${plain}"`, process.env, { args: quotes, cwd: dir })
  assert.deepEqual(JSON.parse(spawnSync(other.file, other.args, { cwd: dir, input: '', encoding: 'utf8', windowsHide: true, timeout: 30_000 }).stdout).slice(2), quotes)
  // What cmd.exe would change on the way, or run for itself.
  for (const word of ['a&b', 'a|b', '(1)', '100%', '%PATH% x', 'a^b c', 'one\ntwo', '{"a":"b & c"}']) assert.throws(() => start([word]), /Start it in a terminal/, word)
  // Each alone would do, but a quote in one changes how cmd.exe reads the others; and `/ ?` asks for its help.
  for (const words of [['a"b', 'x & y'], ['x & y', 'a"b'], ['{"a":"b c"}', 'x & y'], ['/?'], ['/', '?']]) assert.throws(() => pipeCommand(`"${plain}"`, process.env, { args: words, cwd: dir }), /Start it in a terminal/, words.join(' '))
  // cmd.exe leaves a network folder for the Windows folder.
  assert.throws(() => start([], '\\\\server\\share'), /network folder/)
  // Not known what more it is given, or where: not started so.
  assert.throws(() => pipeCommand(`"${program}"`, process.env), /cannot be started without a shell/)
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
