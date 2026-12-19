import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FirstScreen } from './firstScreen.ts'

function screen() {
  const idle: (() => void)[] = []
  const first = new FirstScreen((run) => idle.push(run))
  return { first, idle: () => idle.splice(0).forEach((run) => run()), asked: () => idle.length }
}

test('what is put off starts once, after the screen is shown and the page is idle', () => {
  const { first, idle } = screen()
  const ran: string[] = []
  first.after(() => void ran.push('a'))
  first.after(() => void ran.push('b'))
  assert.equal(ran.length, 0)
  first.shown()
  assert.equal(ran.length, 0)
  idle()
  assert.equal(ran.join(), 'a,b')
})

test('once the screen is there, it starts at once', () => {
  const { first, idle, asked } = screen()
  first.shown()
  idle()
  let ran = 0
  first.after(() => void ran++)
  assert.equal(ran, 1)
  first.shown()
  assert.equal(asked(), 0)
})

test('taken back while waiting, it never starts; after it started, its own cleanup runs', () => {
  const { first, idle } = screen()
  let ran = 0
  let ended = 0
  first.after(() => void ran++)()
  const end = first.after(() => () => void ended++)
  first.shown()
  idle()
  assert.equal(ran, 0)
  assert.equal(ended, 0)
  end()
  assert.equal(ended, 1)
})
