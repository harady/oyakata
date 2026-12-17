// On Windows the terminal library takes a terminal off its list on a thread of that terminal's own,
// and 1.1.0 does so without a lock: two programs ending at about the same moment ended the whole
// app, or left it waiting in a message box that nobody saw (microsoft/node-pty#921). The app uses
// 1.1.0 with the fixed part in place of its own (scripts/pty-windows-part.mjs).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { ptyScriptsMark } from './shared/hostFingerprint.ts'

const require = createRequire(import.meta.url)
const folder = (name: string) => dirname(require.resolve(`${name}/package.json`))

test('the terminal library has the fixed Windows part, for both processors', () => {
  for (const part of ['win32-x64', 'win32-arm64'].map((system) => join('prebuilds', system, 'conpty.node')))
    assert.ok(readFileSync(join(folder('node-pty'), part)).equals(readFileSync(join(folder('node-pty-windows-part'), part))), `${part}: run pnpm install`)
})

test('on Windows the mark of the session host’s code tells the fixed part, so a host left running is not used on with the old one', { skip: process.platform !== 'win32' }, () => {
  const lib = join(folder('node-pty'), 'lib')
  const { version } = JSON.parse(readFileSync(join(folder('node-pty-windows-part'), 'package.json'), 'utf8')) as { version: string }
  assert.ok(readFileSync(join(lib, 'windowsPart.js'), 'utf8').includes(`node-pty ${version}.`), 'run pnpm install')
  const without = mkdtempSync(join(tmpdir(), 'oyakata-pty-lib-'))
  try {
    cpSync(lib, without, { recursive: true, filter: (file) => basename(file) !== 'windowsPart.js' })
    assert.notEqual(ptyScriptsMark(lib), ptyScriptsMark(without))
  } finally {
    rmSync(without, { recursive: true, force: true })
  }
})

test('terminals whose programs end at the same moment each say so', { skip: process.platform !== 'win32', timeout: 60_000 }, async () => {
  const pty = require('node-pty') as typeof import('node-pty')
  for (let round = 0; round < 4; round++) {
    const codes = await Promise.all(Array.from({ length: 12 }, () => {
      const term = pty.spawn(process.env.ComSpec || 'cmd.exe', '/d /c exit 7', { cols: 80, rows: 24 })
      term.onData(() => {})
      return new Promise<number>((done) => term.onExit(({ exitCode }) => done(exitCode)))
    }))
    assert.deepEqual(codes, Array(12).fill(7))
  }
})
