import assert from 'node:assert/strict'
import test from 'node:test'
import { MARK_INK, isUndoKey } from './renderer/src/markup.ts'

const press = (key: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({
  key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods,
})

test('Ctrl+Z, or Cmd+Z on a Mac, takes back the last mark; no other press does', () => {
  assert.equal(isUndoKey(press('z', { ctrlKey: true })), true)
  assert.equal(isUndoKey(press('Z', { metaKey: true })), true)
  assert.equal(isUndoKey(press('z')), false)
  assert.equal(isUndoKey(press('z', { ctrlKey: true, shiftKey: true })), false)
  assert.equal(isUndoKey(press('z', { ctrlKey: true, altKey: true })), false)
  assert.equal(isUndoKey(press('y', { ctrlKey: true })), false)
})

test('marks are drawn in one colour', () => {
  assert.match(MARK_INK, /^#[0-9a-f]{6}$/)
})
