import assert from 'node:assert/strict'
import test from 'node:test'
import { HeldPlaces, lineAt } from './renderer/src/chatPlaces.ts'

/** Pieces of these heights, the first 12 px down the list. */
const topsOf = (...heights: number[]) => Float64Array.from([12, ...heights.map((_, i) => 12 + heights.slice(0, i + 1).reduce((a, b) => a + b, 0))])
/** A place as a height in the list as it was taken to be. */
const heightOf = (places: HeldPlaces, top: number, most: number) => {
  const { piece, part, beyond } = places.at(top, most)
  return places.tops[piece]! + part * places.height(piece) + beyond
}

test("the thumb's ends are the conversation's ends, whatever was shown as it was taken", () => {
  const tops = topsOf(100, 300, 50, 600)
  const [view, end] = [400, tops.at(-1)!]
  const most = end - view
  for (const [takenAt, shown] of [[most, end], [0, 0], [300, 320], [300, 900]] as const) {
    const places = new HeldPlaces(tops, takenAt, shown)
    assert.deepEqual(places.at(0, most), { piece: 0, part: 0, beyond: -12 })
    assert.equal(lineAt(0, most, view), 0)
    assert.deepEqual(places.at(most, most), { piece: 3, part: 1, beyond: 0 })
    assert.equal(lineAt(most, most, view), view)
  }
})

test('what was shown as the thumb was taken stays there, and the place goes on from it without a jump', () => {
  const tops = topsOf(...Array.from({ length: 60 }, (_, i) => 40 + ((i * 37) % 300)))
  const most = tops.at(-1)! - 500
  const taken = most * 0.4
  // Rows read above were shorter than estimated: what is shown is not what the estimate has there.
  const shown = taken + 900
  const places = new HeldPlaces(tops, taken, shown)
  assert.ok(Math.abs(heightOf(places, taken, most) - shown) < 0.001)
  let last = -1
  for (let top = 0; top <= most; top += 10) {
    const now = heightOf(places, top, most)
    assert.ok(now > last, `on from ${last} at ${top}: ${now}`)
    assert.ok(last < 0 || now - last < 20, `no jump at ${top}: ${last} -> ${now}`)
    last = now
  }
})

test('a place is how far into a piece, and the line goes down the view as the thumb down its track', () => {
  const places = new HeldPlaces(topsOf(100, 0, 200), 0, 0)
  assert.deepEqual(places.placeOf(62), { piece: 0, part: 0.5, beyond: 0 })
  assert.deepEqual(places.placeOf(212), { piece: 2, part: 0.5, beyond: 0 })
  assert.deepEqual(places.placeOf(400), { piece: 2, part: 1, beyond: 88 })
  assert.equal(lineAt(250, 1000, 400), 100)
  // A list that does not scroll is at its end.
  assert.equal(lineAt(0, 0, 400), 400)
})
