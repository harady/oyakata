import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SECONDS_WITHOUT_A_FRAME, watchFirstFrame } from './renderer/src/firstFrame.ts'

/** A page whose seconds pass as told: how long each took, and whether it was seen. */
function page() {
  let time = 0
  let seen = true
  let frame = () => {}
  let tick: (() => void) | null = null
  let told = 0
  let drawnAfterAll = 0
  watchFirstFrame((drawn) => { if (drawn) drawnAfterAll++; else told++ }, {
    onFrame: (callback) => { frame = callback },
    seen: () => seen,
    now: () => time,
    every: (_ms, callback) => { tick = callback; return () => { tick = null } },
  })
  return {
    seconds: (n: number, took = 1000) => { for (let i = 0; i < n; i++) { time += took; tick?.() } },
    see: (now: boolean) => { seen = now },
    draw: () => frame(),
    told: () => told,
    drawnAfterAll: () => drawnAfterAll,
    watching: () => tick !== null,
  }
}

test('a page that is seen and never drawn is told of, and again as long as it is not drawn', () => {
  const p = page()
  p.seconds(SECONDS_WITHOUT_A_FRAME - 1)
  assert.equal(p.told(), 0)
  p.seconds(1)
  assert.equal(p.told(), 1)
  p.seconds(SECONDS_WITHOUT_A_FRAME)
  assert.equal(p.told(), 2)
  p.draw()
  p.seconds(60)
  assert.equal(p.told(), 2)
  assert.equal(p.drawnAfterAll(), 1)
})

test('a page that is drawn is watched no more', () => {
  const p = page()
  p.seconds(3)
  p.draw()
  p.seconds(60)
  assert.equal(p.told() + p.drawnAfterAll(), 0)
  assert.equal(p.watching(), false)
})

test('the time a page is not seen does not count, nor what came before it', () => {
  const p = page()
  p.seconds(SECONDS_WITHOUT_A_FRAME - 1)
  p.see(false)
  p.seconds(600)
  p.see(true)
  p.seconds(SECONDS_WITHOUT_A_FRAME - 1)
  assert.equal(p.told(), 0)
  p.seconds(1)
  assert.equal(p.told(), 1)
})

test('a computer that slept, or cannot keep up, is given its time again', () => {
  const p = page()
  p.seconds(SECONDS_WITHOUT_A_FRAME - 1)
  p.seconds(1, 3_600_000)
  p.seconds(SECONDS_WITHOUT_A_FRAME - 1)
  assert.equal(p.told(), 0)
  const slow = page()
  slow.seconds(100, 2000)
  assert.equal(slow.told(), 0)
})
