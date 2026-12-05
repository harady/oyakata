import assert from 'node:assert/strict'
import test from 'node:test'
import { StartsOverAndOver } from './main/startsOverAndOver.ts'

test('a reader starting to follow a conversation over and over is found, and the log told once a minute', () => {
  const told: string[] = []
  const restarts = new StartsOverAndOver((line) => told.push(line))
  const name = () => '"Sub five"'
  // As a page drawing a chat again and again: ten starts in two seconds are as usual.
  for (let i = 0; i < 10; i++) assert.equal(restarts.note('page\ns-1', name, 1000, 1000 + i * 100), false)
  assert.equal(restarts.note('page\ns-1', name, 1000, 2000), true)
  assert.deepEqual(told, ['A page started following the conversation of "Sub five" 11 times in 2 s; each start waits 1000 ms'])
  assert.equal(restarts.note('page\ns-1', name, 1000, 2050), true)
  assert.equal(told.length, 1, 'told once a minute')
  // Another reader of the same conversation is not slowed.
  assert.equal(restarts.note('other page\ns-1', name, 1000, 2100), false)
  // Starts that keep a while apart are as usual again.
  assert.equal(restarts.note('page\ns-1', name, 1000, 5000), false)
  for (let i = 1; i < 10; i++) assert.equal(restarts.note('page\ns-1', name, 1000, 5000 + i * 300), false)
  // Over and over again much later: told again.
  for (let i = 0; i < 11; i++) restarts.note('page\ns-1', name, 1000, 70_000 + i * 10)
  assert.equal(told.length, 2)
})
