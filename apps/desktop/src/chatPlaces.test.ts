import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChatEntry } from '@oyakata/core'
import { Glimpses, isFaint } from './renderer/src/chatGlimpses.ts'
import { HeldPlaces, lineAt } from './renderer/src/chatPlaces.ts'
import type { ChatOutline } from './shared/chatOutline.ts'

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

/** An outline of `count` turns with a question, steps and a reply each, 1000 bytes apart. */
const outlineOf = (count: number): ChatOutline => {
  const each = <T,>(value: (i: number) => T) => Array.from({ length: count }, (_, i) => value(i))
  return { size: count * 1000, at: each((i) => i * 1000), ask: each(() => 10), askBreaks: each(() => 0), pictures: each(() => 0), steps: each((i) => i % 2), reply: each(() => 20), replyBreaks: each(() => 0), replyAt: each((i) => i * 1000 + 500) }
}
const answer = (turns: [number, number][]): ChatEntry[][] => turns.map(([question, reply]) => [
  { kind: 'user', id: `u${question}`, text: `Question at ${question}`, images: [] },
  { kind: 'text', id: `t${reply}`, text: `Reply at ${reply}` },
])
const settled = async (test: () => boolean) => {
  for (let i = 0; i < 1000 && !test(); i++) await new Promise((r) => setImmediate(r))
  assert.ok(test(), 'settles')
}

test('the turns nearest the thumb are read first, then all the others, some at a time', async () => {
  const outline = outlineOf(200)
  const asked: number[][] = []
  const glimpses = new Glimpses(async (turns) => {
    asked.push(turns.map(([question]) => question / 1000))
    return answer(turns)
  })
  let came = 0
  glimpses.read(outline, 150, () => came++)
  await settled(() => outline.at.every((_, i) => glimpses.of(outline, i)))
  assert.ok(asked[0]!.includes(150) && Math.min(...asked[0]!) >= 130 && Math.max(...asked[0]!) <= 170, `first: ${asked[0]}`)
  assert.equal(asked.flat().length, 200, 'each once')
  assert.equal(came, asked.length)
  // Its question, a faint row for its steps, and its reply, named as the conversation names them.
  const shown = glimpses.of(outline, 3)!
  assert.deepEqual(shown.map((b) => [b.kind, isFaint(b)]), [['user', false], ['turn-steps', true], ['text', false]])
  assert.deepEqual([shown[0]!.id, shown[2]!.id], ['u3000', 't3500'])
  assert.deepEqual(glimpses.of(outline, 4)!.map((b) => b.kind), ['user', 'text'])
})

test('a turn that went on since is read again, one that could not be read is not asked for without end, and nothing is kept once cleared', async () => {
  const outline = outlineOf(40)
  let asks = 0
  const glimpses = new Glimpses(async (turns) => {
    asks++
    return answer(turns).map((entries, i) => (turns[i]![0] === 5000 ? [] : entries))
  })
  glimpses.read(outline, 39, () => {})
  await settled(() => outline.at.every((_, i) => glimpses.of(outline, i)))
  assert.ok(glimpses.of(outline, 5)!.every(isFaint), 'faint rows where it could not be read')
  const grown: ChatOutline = { ...outline, replyAt: outline.replyAt.with(39, 39_800) }
  assert.equal(glimpses.of(grown, 39), undefined)
  const before = asks
  glimpses.read(grown, 39, () => {})
  await settled(() => glimpses.of(grown, 39) !== undefined)
  assert.equal(asks, before + 1)
  glimpses.clear()
  assert.equal(glimpses.of(grown, 3), undefined)
})

test('when the conversation cannot be read, it is not asked for over and over', async () => {
  let asks = 0
  const glimpses = new Glimpses(async () => {
    asks++
    return null
  })
  glimpses.read(outlineOf(100), 50, () => {})
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r))
  assert.equal(asks, 1)
})
