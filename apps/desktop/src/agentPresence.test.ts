import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { vendorById } from '@oyakata/core'
import { agentInstalled, firstSessionAgent } from './main/agentPresence.ts'
import { programOnPath } from './main/hiddenRun.ts'

const ready = async () => true
const absent = 'oyakata-test-no-such-cli'

test('the only installed standard agent is selected for the first session', async () => {
  for (const agent of ['claude', 'codex', 'grok', 'antigravity']) {
    assert.equal(await firstSessionAgent({}, async (id) => id === agent), agent)
  }
  assert.equal(await firstSessionAgent({ commands: { codex: 'sample' } }, async (_, command) => command === 'sample'), 'codex')
})

test('a first session keeps the usual default when the choice is uncertain or already set', async () => {
  assert.equal(await firstSessionAgent({}, async () => false), undefined)
  assert.equal(await firstSessionAgent({}, async (id) => id === 'codex' || id === 'grok'), undefined)
  assert.equal(await firstSessionAgent({}, async (id) => id === 'claude' ? null : id === 'codex'), undefined)
  assert.equal(await firstSessionAgent({ hiddenAgents: ['codex'] }, async (id) => id === 'codex'), undefined)
  assert.equal(await firstSessionAgent({ defaultVendor: 'shell' }, async () => assert.fail('unexpected lookup')), undefined)
})

test('only a missing program blocks a start, including terminal-only agents', async () => {
  for (const vendor of ['claude', 'codex', 'grok', 'antigravity', 'opencode', 'gemini'] as const) {
    assert.equal(await agentInstalled(vendor, absent, true, ready), false)
    assert.equal(await agentInstalled(vendor, '"' + process.execPath + '" --version', true, ready), true)
    assert.equal(await agentInstalled(vendor, vendorById(vendor).command, true, ready), null)
  }
})

test('a shell or an unknown command is not evidence of a missing agent', async () => {
  assert.equal(await agentInstalled('shell', absent), null)
  assert.equal(await agentInstalled('codex', ''), null)
})

test('a found program stays available with a complex path or quoted punctuation in arguments', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tools (x86) Jos\u00e9-'))
  try {
    const file = join(dir, process.platform === 'win32' ? 'agent.cmd' : 'agent')
    writeFileSync(file, '', { mode: 0o755 })
    assert.equal(await agentInstalled('claude', '"' + file + '"', false, ready), true)
    assert.equal(await agentInstalled('claude', 'node --label "a;b"', false, ready), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a failed login PATH read still finds programs on the inherited PATH', async () => {
  assert.equal(await agentInstalled('claude', 'node', false, async () => false), true)
})

test('leave shell syntax and session-relative paths to the shell', async () => {
  for (const command of [
    "& 'C:\\my agent\\claude.cmd'",
    "& 'C:\\my agent\\onlyps.ps1'",
    '$env:X=1; cmd /c ver',
    '$env:USERPROFILE\\bin\\claude',
    'C:\\my` agent\\claude.cmd',
    'NAME=value claude',
    '$HOME/bin/claude',
    'my\\ agent --login',
    './bin/agent',
  ]) {
    assert.equal(await agentInstalled('claude', command, false, ready), null, command)
  }
})

test('a Windows script can be resolved by PowerShell even without an executable shim', { skip: process.platform !== 'win32' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-script-'))
  try {
    const base = join(dir, 'onlyps')
    writeFileSync(base + '.ps1', '')
    assert.equal(await agentInstalled('claude', '"' + base + '"', false, ready), null)
    assert.equal(await agentInstalled('claude', '"' + base + '.ps1"', false, ready), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('access errors on Windows app execution aliases are inconclusive, and lookup can continue', () => {
  const fail = (code: string) => { throw Object.assign(new Error(code), { code }) }
  for (const code of ['EACCES', 'EPERM', 'EIO', 'ENOENT', 'ENOTDIR']) {
    const result = programOnPath('agent', 'win32', 'WindowsApps', '.EXE', () => fail(code))
    assert.equal(result, code === 'ENOENT' || code === 'ENOTDIR' ? false : null, code)
  }
  assert.equal(programOnPath('agent', 'win32', 'WindowsApps;bin', '.EXE', (file) => file.startsWith('bin') || fail('EACCES')), true)
  assert.equal(programOnPath('agent', 'darwin', undefined, undefined), null)
})

test('a late login PATH is awaited and a failed read cannot prove absence', async () => {
  let finish!: (ok: boolean) => void
  const reading = new Promise<boolean>((resolve) => { finish = resolve })
  const lookup = agentInstalled('claude', absent, false, () => reading)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(await Promise.race([lookup, 'pending']), 'pending')
  finish(true)
  assert.equal(await lookup, false)
  assert.equal(await agentInstalled('claude', absent, false, async () => false), null)
})
