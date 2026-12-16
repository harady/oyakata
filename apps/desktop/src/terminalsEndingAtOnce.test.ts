// On Windows the terminal library takes a terminal off its list on a thread of that terminal's own,
// and 1.1.0 does so without a lock: two programs ending at about the same moment ended the whole
// app, or left it waiting in a message box that nobody saw (microsoft/node-pty#921). The app uses
// 1.1.0 with the fixed part in place of its own (scripts/pty-windows-part.mjs).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ptyPartsMark } from './shared/hostFingerprint.ts'

const require = createRequire(import.meta.url)
const folder = (name: string) => dirname(require.resolve(`${name}/package.json`))

test('the terminal library has the fixed Windows part, for both processors', () => {
  for (const part of ['win32-x64', 'win32-arm64'].map((system) => join('prebuilds', system, 'conpty.node')))
    assert.ok(readFileSync(join(folder('node-pty'), part)).equals(readFileSync(join(folder('node-pty-windows-part'), part))), `${part}: run pnpm install`)
})

test('a compiled part replaced changes the mark of the session host’s code, so a host left running is not used on with the old one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-pty-parts-'))
  try {
    const own = join(dir, 'prebuilds', `${process.platform}-${process.arch}`)
    mkdirSync(own, { recursive: true })
    writeFileSync(join(own, 'conpty.node'), 'one')
    const before = ptyPartsMark(dir)
    // What the host's copy leaves out (see hostFiles.ts) is not in the mark: its own would differ.
    writeFileSync(join(own, 'conpty.pdb'), 'symbols')
    mkdirSync(join(dir, 'prebuilds', 'another-system'))
    writeFileSync(join(dir, 'prebuilds', 'another-system', 'pty.node'), 'other')
    assert.equal(ptyPartsMark(dir), before)
    writeFileSync(join(own, 'conpty.node'), 'two')
    assert.notEqual(ptyPartsMark(dir), before)
  } finally {
    rmSync(dir, { recursive: true, force: true })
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
