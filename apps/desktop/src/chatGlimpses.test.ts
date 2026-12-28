// What a chat keeps of the turns it has not read, as its scrollbar's thumb is dragged through them.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ChatEntry } from '@oyakata/core'
import type { ChatOutline } from './shared/chatOutline.ts'
import { Glimpses, isFaint, KEPT_MAX, type ReadTurns } from './renderer/src/chatGlimpses.ts'

/** An outline of `count` turns with a question, steps and a reply each, 1000 bytes apart. */
const outlineOf = (count: number): ChatOutline => {
  const each = <T,>(value: (i: number) => T) => Array.from({ length: count }, (_, i) => value(i))
  return { size: count * 1000, at: each((i) => i * 1000), ask: each(() => 10), askBreaks: each(() => 0), pictures: each(() => 0), askHead: each(() => 0).map(() => null), steps: each((i) => i % 2), reply: each(() => 20), replyBreaks: each(() => 0), replyAt: each((i) => i * 1000 + 500) }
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

test('what could not be read is read as the thumb next moves', async () => {
  for (const fail of [async () => null, async () => { throw new Error('the worker ended') }]) {
    const outline = outlineOf(140)
    const asked: number[][] = []
    const glimpses = new Glimpses(async (turns) => {
      asked.push(turns.map(([question]) => question / 1000))
      return asked.length === 1 ? fail() : answer(turns)
    })
    glimpses.read(outline, 70, () => {})
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r))
    assert.equal(asked.length, 1, 'not again by itself')
    assert.equal(glimpses.of(outline, 70), undefined)
    glimpses.read(outline, 71, () => {})
    await settled(() => outline.at.every((_, i) => glimpses.of(outline, i)))
    assert.ok(asked[1]!.includes(71) && asked[1]!.includes(70), `first again: ${asked[1]}`)
    assert.equal(asked.slice(1).flat().length, 140, 'each once')
  }
})

test('read in part, only the turns that could not be read are asked for again', async () => {
  const outline = outlineOf(140)
  const asked: number[][] = []
  let fail = () => {}
  const glimpses = new Glimpses(async (turns) => {
    asked.push(turns.map(([question]) => question / 1000))
    return asked.length === 2 ? new Promise((done) => { fail = () => done(null) }) : answer(turns)
  })
  glimpses.read(outline, 70, () => {})
  await settled(() => asked.length === 2)
  // Moved on while it was on its way.
  glimpses.read(outline, 75, () => {})
  fail()
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r))
  assert.equal(asked.length, 2)
  glimpses.read(outline, 76, () => {})
  await settled(() => outline.at.every((_, i) => glimpses.of(outline, i)))
  assert.deepEqual([...asked[0]!, ...asked.slice(2).flat()].sort((a, b) => a - b), outline.at.map((_, i) => i), 'each once but those that failed')
})

/** Turns of a question and a reply `length` characters long; `looks` counts how often one is looked up. */
function conversation(turns: number, length: number, told = length) {
  const looks = { count: 0 }
  const counted = (xs: number[]) => new Proxy(xs, { get: (t, key, at) => {
    if (typeof key === 'string' && /^\d+$/.test(key)) looks.count++
    return Reflect.get(t, key, at) as unknown
  } })
  const each = (of: (i: number) => number) => Array.from({ length: turns }, (_, i) => of(i))
  const outline: ChatOutline = {
    size: turns * 100, at: each((i) => i * 100), ask: each(() => 10), askBreaks: each(() => 0), pictures: each(() => 0), askHead: each(() => 0).map(() => null),
    steps: each(() => 1), reply: each(() => told), replyBreaks: each(() => 0), replyAt: counted(each((i) => i * 100 + 50)),
  }
  const asked: number[][] = []
  const waiting: (() => void)[] = []
  const ask: ReadTurns = (want) => {
    asked.push(want.map(([at]) => at / 100))
    const read = want.map(([at, reply]): ChatEntry[] => [
      { kind: 'user', id: `u${at}`, text: 'a question', images: [] },
      { kind: 'text', id: `t${reply}`, text: 'x'.repeat(length) },
    ])
    return new Promise((done) => waiting.push(() => done(read)))
  }
  const glimpses = new Glimpses(ask)
  /** Lets what was asked for come, until nothing more is asked (or that many times). */
  const come = async (most = Infinity) => {
    for (let i = 0; i < most && waiting.length; i++) {
      waiting.shift()!()
      for (let turn = 0; turn < 10; turn++) await Promise.resolve()
    }
  }
  const here = () => Array.from({ length: turns }, (_, i) => i).filter((i) => glimpses.of(outline, i))
  return { outline, glimpses, asked, come, here, looks }
}

test('every turn is read once, the nearest first, and none is looked at over and over', async () => {
  const { outline, glimpses, asked, come, here, looks } = conversation(4096, 20)
  glimpses.read(outline, 1000, () => {})
  await come()
  assert.ok(asked[0]!.every((i) => Math.abs(i - 1000) <= 16), `the first: ${asked[0]!.join(' ')}`)
  assert.equal(asked.flat().length, 4096)
  assert.equal(new Set(asked.flat()).size, 4096)
  // Each is looked at a few times as it is asked for and kept, whatever the number of turns.
  assert.ok(looks.count < 4096 * 6, `${looks.count} looks`)
  assert.equal(here().length, 4096)
  // All here: the thumb moving on asks for nothing more.
  const batches = asked.length
  glimpses.read(outline, 1001, () => {})
  await come()
  assert.equal(asked.length, batches)
})

test('no more text is kept than its limit: the turns farthest from the thumb give way', async () => {
  const each = 100_000
  // As the outline told it, and with an outline that took the replies to be much shorter.
  for (const told of [each, 10]) {
    const { outline, glimpses, asked, come, here } = conversation(640, each, told)
    for (let at = 0; at < 640; at += 20) {
      glimpses.read(outline, at, () => {})
      await come()
      const kept = here()
      assert.ok(kept.length * each <= KEPT_MAX, `${kept.length} turns kept at ${at}`)
      assert.ok(kept.length * each > KEPT_MAX * 0.8, `${kept.length} turns kept at ${at}`)
      assert.ok(kept.includes(at), `the thumb's own turn ${at} is here`)
      assert.ok(kept.at(-1)! - kept[0]! === kept.length - 1, 'those kept are next to each other')
    }
    assert.ok(!glimpses.of(outline, 0), 'the first, far away by now, is let go of')
    const read = asked.flat().length
    assert.ok(read < 640 * 1.5, `${read} turns read for 640`)
    // Back at the start: read again.
    glimpses.read(outline, 0, () => {})
    await come()
    assert.ok(glimpses.of(outline, 0))
  }
})

test('let go of, no more is read; what was on its way is kept for the next time', async () => {
  const { outline, glimpses, asked, come, here } = conversation(640, 20)
  let told = 0
  glimpses.read(outline, 600, () => told++)
  assert.equal(asked.length, 1)
  glimpses.stop()
  await come()
  assert.equal(asked.length, 1, 'nothing more is asked for')
  assert.equal(told, 0)
  assert.equal(here().length, asked[0]!.length)
  // Held again before that came, or after: on from there.
  glimpses.read(outline, 600, () => told++)
  await come()
  assert.equal(here().length, 640)
  assert.equal(asked.flat().length, 640)
  assert.ok(told > 0)
})

test('a conversation read anew keeps nothing of before, nor what was on its way', async () => {
  const { outline, glimpses, asked, come, here } = conversation(100, 20)
  glimpses.read(outline, 50, () => {})
  await come(1)
  glimpses.clear()
  await come()
  assert.deepEqual(here(), [])
  assert.equal(asked.length, 2)
})
