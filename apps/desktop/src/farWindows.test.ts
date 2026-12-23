// The words a Windows machine is given over SSH (src/main/farWindows.ts), whichever shell its server
// has, and the archive its `tar` opens. e2e/far-windows.e2e.mjs does it whole.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { isWindowsProgram, ourPath, powershell, psString, tarOf, windowsWord } from './main/farWindows.ts'

test('a script goes packed in letters, and a text in it stays a text', () => {
  const command = powershell(`Get-Item ${psString("it's a ‘quoted’ $name")}`)
  assert.match(command.join(' '), /^powershell [\w -]+ [\w+/=]+$/)
  assert.ok(Buffer.from(command.at(-1)!, 'base64').toString('utf16le').endsWith("Get-Item 'it''s a ‘‘quoted’’ $name'"))
})

test('only a program of ours, or the tar of Windows, goes as it stands', () => {
  assert.ok(isWindowsProgram(ourPath('node-v1.2.3-win-x64', 'node.exe')))
  assert.ok(isWindowsProgram('C:\\Windows\\System32\\tar.exe'))
  for (const other of ['.oyakata\\host\\a b', '.oyakata\\host\\a&calc', '.oyakata/host/a', 'C:\\Windows\\System32\\cmd.exe', 'C:\\a b\\tar.exe']) assert.equal(isWindowsProgram(other), false, other)
})

test('a word a shell would read otherwise is packed', () => {
  assert.equal(windowsWord('folders'), 'folders')
  for (const word of ['C:/Users/Some One/%PATH%', "it's", '', 'é'] as const) {
    const packed = windowsWord(word)
    assert.match(packed, /^b64:[\w-]*$/)
    assert.equal(Buffer.from(packed.slice(4), 'base64url').toString(), word)
  }
})

test('the archive holds each file by its path, in blocks', () => {
  const tar = gunzipSync(tarOf(new Map([['a/b.js', Buffer.from('hello')], ['c', Buffer.alloc(512, 1)]])))
  assert.equal(tar.length, 512 * 6)
  const at = (from: number, length: number) => tar.toString('latin1', from, from + length).replace(/\0.*$/s, '')
  assert.deepEqual([at(0, 100), at(124, 12), at(257, 6), at(512, 512)], ['a/b.js', '00000000005', 'ustar', 'hello'])
  assert.equal(at(1024, 100), 'c')
  // The sum of the head's bytes, its own place read as spaces.
  const head = Buffer.from(tar.subarray(0, 512))
  const sum = parseInt(at(148, 8), 8)
  head.fill(' ', 148, 156)
  assert.equal(head.reduce((a, b) => a + b, 0), sum)
  assert.throws(() => tarOf(new Map([['x'.repeat(101), Buffer.alloc(0)]])), /Too long/)
})
