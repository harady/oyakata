import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { CHAT_IMAGE_MAX_BYTES } from '@oyakata/core'
import { pictureData, sentAsPicture } from './main/attachedPicture.ts'

const folder = mkdtempSync(join(tmpdir(), 'picture-'))

test('a picture goes in the message as what its name says it is', () => {
  for (const [name, type] of [['a.png', 'png'], ['b.JPG', 'jpeg'], ['c.jpeg', 'jpeg'], ['d.gif', 'gif'], ['e.webp', 'webp']] as const) {
    writeFileSync(join(folder, name), 'seen')
    assert.equal(pictureData(join(folder, name)), `data:image/${type};base64,${Buffer.from('seen').toString('base64')}`)
    assert.equal(sentAsPicture(name, 4), true)
  }
})

test('another kind of file, one that cannot be read and one too large do not', () => {
  writeFileSync(join(folder, 'notes.txt'), 'words')
  assert.equal(pictureData(join(folder, 'notes.txt')), null)
  assert.equal(pictureData(join(folder, 'gone.png')), null)
  mkdirSync(join(folder, 'folder.png'))
  assert.equal(pictureData(join(folder, 'folder.png')), null)
  writeFileSync(join(folder, 'most.png'), Buffer.alloc(CHAT_IMAGE_MAX_BYTES))
  assert.notEqual(pictureData(join(folder, 'most.png')), null)
  writeFileSync(join(folder, 'large.png'), Buffer.alloc(CHAT_IMAGE_MAX_BYTES + 1))
  assert.equal(pictureData(join(folder, 'large.png')), null)
  assert.equal(sentAsPicture('most.png', CHAT_IMAGE_MAX_BYTES), true)
  assert.equal(sentAsPicture('large.png', CHAT_IMAGE_MAX_BYTES + 1), false)
  assert.equal(sentAsPicture('notes.txt', 5), false)
})
