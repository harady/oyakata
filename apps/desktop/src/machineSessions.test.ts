// A session's terminal on another machine: started in the user's login shell there.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { LOGIN_SHELL, machinePlace, machineTerminal } = await import('./main/machineSessions.ts')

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
