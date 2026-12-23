// A session's terminal on another machine: started in the user's login shell there.

import { strict as assert } from 'node:assert'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { asProgram, LOGIN_SHELL, machinePlace, machineTerminal, machineWindowsTerminal } = await import('./main/machineSessions.ts')

test('a place of another machine is its machine and its path there; one of this computer is none', () => {
  assert.deepEqual(machinePlace('wsl://Ubuntu/home/me/web'), { machine: { kind: 'wsl', name: 'Ubuntu' }, path: '/home/me/web' })
  assert.equal(machinePlace('C:\\work\\web'), null)
  assert.equal(machinePlace('/home/me/web'), null)
  assert.equal(machinePlace('wsl://Ubuntu/home/../etc'), null)
})

test('an agent runs in the login shell there, which is left after it; a shell alone is that shell', () => {
  const agent = machineTerminal('/home/me/web', 'claude --resume x', { cols: 100, rows: 30 }, '0.1.29')
  assert.deepEqual([agent.file, ...agent.args.slice(2)], ['/bin/sh', 'sh', '/home/me/web', 'claude --resume x'])
  assert.deepEqual(agent.then?.args.slice(2), ['sh', '/home/me/web', ''])
  assert.equal(agent.cwd, '/')
  assert.equal(agent.statusSource, 'activity')
  // Only what the app sends: none of this computer's variables.
  assert.deepEqual(Object.keys(agent.env).sort(), ['COLORTERM', 'FORCE_HYPERLINK', 'LANG', 'PATH', 'TERM', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION'])
  const shell = machineTerminal('/home/me/web', '', { cols: 1, rows: 1 }, '0.1.29')
  assert.equal(shell.args.at(-1), '')
  assert.equal(shell.then, undefined)
  assert.deepEqual([shell.cols, shell.rows], [2, 2])
})

test('the login shell finds the home and the folder from nothing but PATH', { skip: process.platform !== 'linux' }, () => {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-login-')))
  const run = (path: string, command: string) => execFileSync('/bin/sh', ['-c', LOGIN_SHELL, 'sh', path, command], {
    env: { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  })
  const said = run(folder, 'printf "%s|%s|%s" "$PWD" "$HOME" "$USER"').trim().split('\n').pop()!.split('|')
  assert.equal(said[0], folder)
  assert.ok(said[1] && said[1] !== '/', String(said[1]))
  assert.ok(said[2])
  assert.throws(() => run(join(folder, 'gone'), 'true'), /The folder is not there/)
})

test("a far session's settings keep those its command gives, and give way to a file there", async () => {
  const { farClaudeSettings } = await import('./main/machineSessions.ts')
  const ours = { hooks: { Stop: [{ hooks: [{ type: 'http', url: 'http://127.0.0.1:1/h' }] }] } }
  assert.deepEqual(farClaudeSettings(['claude'], ours), ours)
  const joined = farClaudeSettings(['claude', '--settings', '{"permissions":{"deny":["Bash(rm:*)"]}}'], ours)
  assert.deepEqual(joined?.permissions, { deny: ['Bash(rm:*)'] })
  assert.deepEqual(joined?.hooks, ours.hooks)
  assert.equal(farClaudeSettings(['claude', '--settings', '/home/me/mine.json'], ours), null)
  assert.equal(farClaudeSettings(['claude', '--settings', '{not json'], ours), null)
})

test('on Windows, an agent runs in PowerShell there, with that machine’s variables, and a PowerShell is left after it', () => {
  const env = { Path: 'C:\\Windows\\system32', USERPROFILE: 'C:\\Users\\Some One', SystemRoot: 'C:\\Windows' }
  const agent = machineWindowsTerminal('C:/Users/Some One/web', 'claude --resume x', { cols: 100, rows: 30 }, '0.1.29', env)
  assert.equal(agent.file, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  assert.equal(agent.cwd, 'C:\\Users\\Some One')
  assert.equal(agent.statusSource, 'activity')
  assert.equal(agent.env.Path, 'C:\\Windows\\system32')
  assert.equal(agent.env.TERM_PROGRAM, 'Oyakata')
  const script = Buffer.from(agent.args.at(-1)!, 'base64').toString('utf16le')
  assert.match(script, /Set-Location -LiteralPath 'C:\/Users\/Some One\/web'/)
  assert.ok(script.includes("Get-Command 'claude' -CommandType Application"), script)
  assert.ok(script.endsWith('{ & $program.Source --resume x } else { claude --resume x }'), script)
  assert.equal(agent.then?.file, agent.file)
  assert.ok(agent.then?.args.includes('-NoExit'))
  const shell = machineWindowsTerminal('C:/web', '', { cols: 1, rows: 1 }, '0.1.29', env)
  assert.ok(shell.args.includes('-NoExit'))
  assert.equal(shell.then, undefined)
  assert.equal(shell.statusSource, 'none')
})

test('PowerShell goes to a folder of any name, and says so when it is not there', { skip: process.platform !== 'win32' }, () => {
  const folder = join(realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-ps-'))), "it's [a] $folder")
  mkdirSync(folder)
  const run = (path: string, command: string) => {
    const spawn = machineWindowsTerminal(path.replace(/\\/g, '/'), command, { cols: 80, rows: 24 }, '0.1.29', {})
    // Without the profile of the person who runs the tests, which may print words of its own.
    return spawnSync(spawn.file, ['-NoProfile', ...spawn.args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  }
  const here = run(folder, '(Get-Location).ProviderPath')
  assert.equal(here.stdout.trim().toLowerCase(), folder.toLowerCase(), here.stderr)
  const gone = run(join(folder, 'gone'), "'not reached'")
  assert.equal(gone.status, 1)
  assert.match(gone.stdout, /The folder is not there: /)
  assert.doesNotMatch(gone.stdout, /not reached/)
})

test('a command that names a program runs it, not its PowerShell script, which Windows’ own policy refuses', { skip: process.platform !== 'win32' }, () => {
  const bin = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-npm-')))
  // As npm leaves them: a script for each shell.
  writeFileSync(join(bin, 'agent.ps1'), "Write-Output 'from the script'")
  writeFileSync(join(bin, 'agent.cmd'), '@echo from the program %*')
  writeFileSync(join(bin, 'agent'), '#!/bin/sh')
  const run = (command: string) => {
    const spawn = machineWindowsTerminal(bin.replace(/\\/g, '/'), command, { cols: 80, rows: 24 }, '0.1.29', {})
    return spawnSync(spawn.file, ['-NoProfile', '-ExecutionPolicy', 'Restricted', ...spawn.args], {
      encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PATH: `${bin};${process.env.PATH}` },
    })
  }
  const said = run("agent --resume 'two words'")
  assert.equal(said.stdout.trim(), 'from the program --resume "two words"', said.stdout + said.stderr)
  // What is not a program's name runs as written.
  assert.equal(run("Write-Output 'just PowerShell'").stdout.trim(), 'just PowerShell')
  assert.equal(asProgram('& "C:/x y/agent.cmd"'), '& "C:/x y/agent.cmd"')
})
