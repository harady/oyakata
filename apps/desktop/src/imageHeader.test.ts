import { test } from 'node:test'
import assert from 'node:assert/strict'
import { declaredSize } from './main/imageHeader.ts'

const png = (width: number, height: number) => {
  const bytes = Buffer.alloc(33)
  Buffer.from('89504e470d0a1a0a', 'hex').copy(bytes, 0)
  bytes.writeUInt32BE(13, 8)
  bytes.write('IHDR', 12, 'latin1')
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}

test('reads the size a PNG declares, even a huge one in a tiny file', () => {
  assert.deepEqual(declaredSize(png(640, 480)), { width: 640, height: 480 })
  assert.deepEqual(declaredSize(png(60_000, 50_000)), { width: 60_000, height: 50_000 })
})

test('reads the size of a JPEG past its other segments', () => {
  const jpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]), // a segment before the frame
    Buffer.from([0xff, 0xc0, 0x00, 0x0b, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x01, 0x01, 0x11, 0x00]), // 640 × 480
  ])
  assert.deepEqual(declaredSize(jpeg), { width: 640, height: 480 })
})

test('gives nothing for what it cannot read', () => {
  assert.equal(declaredSize(Buffer.from('not an image at all, just text')), null)
  assert.equal(declaredSize(Buffer.from([0xff, 0xd8, 0x00])), null)
})
