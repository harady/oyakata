import assert from 'node:assert/strict'
import { test } from 'node:test'
import { marksMessage, videoTime } from './renderer/src/imageMarks.ts'

test('a time in a video reads as minutes, seconds and tenths', () => {
  assert.equal(videoTime(0), '0:00.0')
  assert.equal(videoTime(0.001), '0:00.0')
  assert.equal(videoTime(3.2), '0:03.2')
  assert.equal(videoTime(75.96), '1:15.9')
  assert.equal(videoTime(3725.5), '1:02:05.5')
})

test('the notes name the video and the time when the picture is one of its frames', () => {
  const marks = [{ n: 1, x: 1, y: 1, w: 0, h: 0, body: 'too dark' }]
  assert.equal(marksMessage(marks), 'Marks on the attached image (numbered as drawn on it):\n1. too dark')
  assert.equal(
    marksMessage(marks, { video: 'out/demo.mp4', at: 3.2 }),
    'Marks on the attached image, the frame of out/demo.mp4 at 0:03.2 (numbered as drawn on it):\n1. too dark',
  )
})
