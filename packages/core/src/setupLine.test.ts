import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setupLine, VENDORS } from './index.ts'

test('each of the four agents has an installer for Windows and for elsewhere', () => {
  for (const vendor of ['claude', 'codex', 'grok', 'antigravity'] as const) {
    assert.match(setupLine(vendor, 'install', 'win32', vendor) ?? '', /install\.ps1/)
    assert.match(setupLine(vendor, 'install', 'darwin', vendor) ?? '', /^curl .*install\.sh \| (ba)?sh$/)
  }
})

test('no command to type holds a line break, which would run it', () => {
  for (const { install } of VENDORS) {
    if (install) assert.doesNotMatch((install.windows ?? '') + (install.others ?? ''), /[\r\n]/)
  }
})

test('an agent with an installer for one system only offers it there', () => {
  assert.equal(setupLine('goose', 'install', 'win32', 'goose'), null)
  assert.match(setupLine('goose', 'install', 'linux', 'goose') ?? '', /^curl .*download_cli\.sh \| bash$/)
  assert.match(setupLine('copilot', 'install', 'win32', 'copilot') ?? '', /^winget install /)
})

test('sign-in starts the command the agent is set to run', () => {
  assert.equal(setupLine('claude', 'sign-in', 'win32', 'claude'), 'claude auth login')
  assert.equal(setupLine('codex', 'sign-in', 'linux', 'my-codex'), 'my-codex login')
  assert.equal(setupLine('antigravity', 'sign-in', 'win32', 'agy'), 'agy')
})

test('Copilot signs in through its own terminal command', () => {
  assert.equal(setupLine('copilot', 'sign-in', 'win32', 'copilot'), 'copilot login')
})

test('Cline signs in through its own terminal command', () => {
  assert.equal(setupLine('cline', 'sign-in', 'win32', 'cline'), 'cline auth')
})

test('Kilo Code signs in through its own terminal command', () => {
  assert.equal(setupLine('kilo', 'sign-in', 'win32', 'kilo'), 'kilo auth login')
})

test('Kimi Code signs in through its own terminal command', () => {
  assert.equal(setupLine('kimi', 'sign-in', 'win32', 'kimi'), 'kimi login')
})

test('Qwen Code signs in through its own terminal command', () => {
  assert.equal(setupLine('qwen', 'sign-in', 'win32', 'qwen'), 'qwen')
})

test('Muse Code installs with its makers\' script and signs in by running muse', () => {
  assert.match(setupLine('muse', 'install', 'win32', 'muse') ?? '', /dev\.meta\.ai\/install\.ps1/)
  assert.match(setupLine('muse', 'install', 'darwin', 'muse') ?? '', /dev\.meta\.ai\/install\.sh/)
  assert.equal(setupLine('muse', 'sign-in', 'win32', 'muse'), 'muse')
})

test('Kiro signs in through its own terminal command', () => {
  assert.equal(setupLine('kiro', 'sign-in', 'win32', 'kiro-cli chat --tui'), 'kiro-cli login')
})

test('Auggie signs in through its own terminal command', () => {
  assert.equal(setupLine('auggie', 'sign-in', 'win32', 'auggie'), 'auggie auth login')
})

test('Droid signs in through its own terminal command', () => {
  assert.equal(setupLine('droid', 'sign-in', 'win32', 'droid'), 'droid')
})

test('OpenCode offers terminal sign-in once installed', () => {
  assert.equal(setupLine('opencode', 'install', 'win32', 'opencode'), null)
  assert.equal(setupLine('opencode', 'sign-in', 'win32', 'opencode'), 'opencode auth login')
})

test('the agents with an update command offer it, on a single unsubmitted line', () => {
  assert.equal(setupLine('antigravity', 'update', 'linux', 'agy'), 'agy update')
  assert.equal(setupLine('antigravity', 'update', 'win32', 'my-agy'), 'my-agy update')
  assert.equal(setupLine('antigravity', 'update', 'linux', 'agy\r'), null)
  assert.equal(setupLine('codex', 'update', 'linux', 'my-codex'), 'my-codex update')
  assert.equal(setupLine('claude', 'update', 'linux', 'claude\n'), null)
  assert.equal(setupLine('grok', 'update', 'linux', 'grok'), null)
})

test('Goose is set up with its own configure command', () => {
  assert.equal(setupLine('goose', 'sign-in', 'win32', 'goose'), 'goose configure')
})

test('Kiro signs in with the program the agent is set to run, not the one on the path', () => {
  assert.equal(setupLine('kiro', 'sign-in', 'win32', 'C:\\tools\\kiro-cli.exe'), 'C:\\tools\\kiro-cli.exe login')
  assert.equal(setupLine('kiro', 'sign-in', 'win32', ''), 'kiro-cli login')
})
