import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { saveFileAttachment } from './main/attachments.ts'

test('a file from a phone is saved beside the pasted images, under its own name, and never over another', () => {
  const dir = mkdtempSync(join(tmpdir(), 'phone-file-'))
  const data = new TextEncoder().encode('hello')
  const first = saveFileAttachment(dir, data, 'notes.txt')
  const second = saveFileAttachment(dir, data, 'notes.txt')
  assert.ok(first && second && first !== second)
  assert.equal(basename(dirname(first)), 'attachments')
  assert.match(basename(first), /^phone-\d{8}-\d{6}-[0-9a-f]{6}-notes\.txt$/)
  assert.equal(readFileSync(first, 'utf8'), 'hello')
})

test('an empty or too big file is not saved', () => {
  const dir = mkdtempSync(join(tmpdir(), 'phone-file-'))
  assert.equal(saveFileAttachment(dir, new Uint8Array(0), 'a.txt'), null)
  assert.equal(saveFileAttachment(dir, new Uint8Array(10), 'a.txt', 5), null)
  assert.equal(saveFileAttachment(dir, 'text', 'a.txt'), null)
  assert.equal(existsSync(join(dir, 'attachments')), false)
})
