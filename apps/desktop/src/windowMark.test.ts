import assert from 'node:assert/strict'
import test from 'node:test'
import { withDot } from './main/windowMark.ts'

test('a dot of the colour is drawn at the lower right, and the rest is left as it was', () => {
  const size = 32
  const plain = Buffer.alloc(size * size * 4, 0)
  const marked = withDot(plain, size, '#3b82f6')
  const at = (x: number, y: number) => (y * size + x) * 4
  // Lower right: opaque, blue (BGRA).
  const p = at(size - 8, size - 8)
  assert.deepEqual([...marked.subarray(p, p + 4)], [0xf6, 0x82, 0x3b, 255])
  // Upper left: untouched. The input is not changed.
  assert.deepEqual([...marked.subarray(0, 4)], [0, 0, 0, 0])
  assert.equal(plain.every((v) => v === 0), true)
  // Not a colour: nothing drawn.
  assert.deepEqual(withDot(plain, size, 'blue'), plain)
})
