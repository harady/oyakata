import assert from 'node:assert/strict'
import test from 'node:test'
import { picturePath, videoPath } from './renderer/src/videoPath.ts'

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

test('a picture is named the same ways, and never one on another computer', () => {
  assert.equal(picturePath('out/shot.png'), 'out/shot.png')
  assert.equal(picturePath('C:/my%20work/shot.JPG'), 'C:/my work/shot.JPG')
  assert.equal(picturePath('file:///C:/my%20work/shot.webp'), 'C:/my work/shot.webp')
  for (const none of ['\\\\server\\share\\shot.png', '//server/share/shot.png', 'file://server/share/shot.png', 'file:////server/share/shot.png', 'https://example.com/shot.png', 'demo.mp4', 'notes.txt']) assert.equal(picturePath(none), null, none)
})

test('what is not a local video is none', () => {
  assert.equal(videoPath('notes.txt'), null)
  assert.equal(videoPath('https://example.com/demo.mp4'), null)
  assert.equal(videoPath('\\\\server\\share\\demo.mp4'), null)
})
