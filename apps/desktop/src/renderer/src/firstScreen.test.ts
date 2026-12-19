import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FirstScreen } from './firstScreen.ts'

function screen() {
  let now = 0
  const idle: (() => void)[] = []
  const timers: { at: number; run: () => void }[] = []
  const first = new FirstScreen({ now: () => now, later: (run, ms) => timers.push({ at: now + ms, run }), whenIdle: (run) => idle.push(run) })
  const pass = (ms: number) => {
    const end = now + ms
    for (;;) {
      const i = timers.findIndex((t) => t.at <= end)
      if (i < 0) break
      const [timer] = timers.splice(i, 1)
      now = timer!.at
      timer!.run()
    }
    now = end
  }
  return { first, pass, idle: () => idle.splice(0).forEach((run) => run()) }
}
const nothingComing = () => false

test('what is put off starts once, after the screen is shown and the page is idle', () => {
  const { first, idle } = screen()
  const ran: string[] = []
  first.after(() => void ran.push('a'))
  first.after(() => void ran.push('b'))
  idle()
  assert.equal(ran.length, 0)
  first.shown(nothingComing)
  assert.equal(ran.length, 0)
  idle()
  assert.equal(ran.join(), 'a,b')
})

test('it waits for the sessions on the screen to draw', () => {
  const { first, idle, pass } = screen()
  let ran = 0
  let coming = true
  first.after(() => void ran++)
  first.shown(() => coming)
  pass(400)
  idle()
  assert.equal(ran, 0)
  coming = false
  pass(50)
  idle()
  assert.equal(ran, 1)
})

test('a session that draws nothing does not hold it for long', () => {
  const { first, idle, pass } = screen()
  let ran = 0
  first.after(() => void ran++)
  first.shown(() => true)
  pass(1600)
  idle()
  assert.equal(ran, 1)
})

test('once the screen is there, it starts at once', () => {
  const { first, idle } = screen()
  first.shown(nothingComing)
  idle()
  let ran = 0
  first.after(() => void ran++)
  assert.equal(ran, 1)
})

test('taken back while waiting, it never starts; after it started, its own cleanup runs', () => {
  const { first, idle } = screen()
  let ran = 0
  let ended = 0
  first.after(() => void ran++)()
  const end = first.after(() => () => void ended++)
  first.shown(nothingComing)
  idle()
  assert.equal(ran, 0)
  assert.equal(ended, 0)
  end()
  assert.equal(ended, 1)
})
