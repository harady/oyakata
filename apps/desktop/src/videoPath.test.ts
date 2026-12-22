import assert from 'node:assert/strict'
import test from 'node:test'
import { videoPath } from './renderer/src/videoPath.ts'

test('a path as written is the path', () => {
  assert.equal(videoPath('out/demo.mp4'), 'out/demo.mp4')
  assert.equal(videoPath('C:\\clips\\demo.webm'), 'C:\\clips\\demo.webm')
  assert.equal(videoPath('/home/me/demo.mov.mp4'), '/home/me/demo.mov.mp4')
})

test('a file address is read once, so distinct file names stay distinct', () => {
  assert.equal(videoPath('file:///C:/clips/Demo%20a.webm'), 'C:/clips/Demo a.webm')
  assert.equal(videoPath('file:///C:/clips/Demo%2520a.webm'), 'C:/clips/Demo%20a.webm')
  assert.equal(videoPath('file:///home/me/a%23b.mp4'), '/home/me/a#b.mp4')
})

test('an address with another computer’s name opens no local file', () => {
  assert.equal(videoPath('file://server/share/demo.mp4'), null)
  assert.equal(videoPath('file://localhost/home/me/demo.mp4'), '/home/me/demo.mp4')
})

test('what is not a local video is none', () => {
  assert.equal(videoPath('notes.txt'), null)
  assert.equal(videoPath('https://example.com/demo.mp4'), null)
  assert.equal(videoPath('\\\\server\\share\\demo.mp4'), null)
})
