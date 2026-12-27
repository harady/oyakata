import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error The checks' scripts are plain JavaScript.
import { completeRounds, difference, judge, LAYOUTS, ORDERS, partLines, perComputer, report, reportLines, ROUNDS } from '../e2e/perf-growing-report.mjs'

type Round = Record<'previous' | 'again' | 'candidate' | 'fixed', number> & { computer: number }
/** Rounds of computers, four each, that swing by a few percent around `level`, evenly to both sides. */
const rounds = (level: Partial<Round> = {}, computers = 8): Round[] =>
  Array.from({ length: computers * ROUNDS }, (_, i) => {
    const computer = Math.floor(i / ROUNDS)
    // As much from one computer to the next as from round to round.
    const swing = (at: number) => 1 + ((computer >> at % 3) % 2 ? 0.015 : -0.015) + ((i >> at % 2) % 2 ? 0.015 : -0.015)
    const { previous = 4, again = 4, candidate = 4, fixed = 4 } = level
    return { computer, previous: previous * swing(0), again: again * swing(1), candidate: candidate * swing(2), fixed: fixed * swing(3) }
  })
const readings = (computers: number) =>
  Array.from({ length: computers }, (_, computer) => ORDERS.flatMap((order: string[], round: number) => order.map((name) => ({ computer, round, name, cpu: 4 })))).flat()

test('over its rounds each version stands once in each place, and follows each other once', () => {
  assert.equal(ORDERS.length, ROUNDS)
  for (let place = 0; place < 4; place++) assert.equal(new Set(ORDERS.map((order: string[]) => order[place])).size, 4)
  const follows = ORDERS.flatMap((order: string[]) => order.slice(1).map((name, i) => `${order[i]} ${name}`))
  assert.equal(new Set(follows).size, 12)
})

test('the range is that of Student’s t over the differences within each round', () => {
  // Differences of 0, 0.1, 0.2, 0.3 and 0.4: middle 0.2, deviation 0.1581, t of four degrees 2.776.
  const five = [0, 0.1, 0.2, 0.3, 0.4].map((change, i) => ({ previous: 3 + i, candidate: (3 + i) * Math.exp(change) }))
  const { change, low, high } = difference(five, ['previous'], ['candidate'])
  const near = (value: number, wanted: number) => assert.ok(Math.abs(Math.log(1 + value / 100) - wanted) < 0.002, `${value} is not near ${wanted}`)
  near(change, 0.2)
  near(low, 0.2 - 0.1963)
  near(high, 0.2 + 0.1963)
})

test('the rounds of a computer count as one reading, their average', () => {
  // What a computer does in all its rounds is seen once: four rounds alike make the range no narrower.
  const changes = [0, 0.05, -0.05, 0.1]
  const all = changes.flatMap((change, computer) => Array.from({ length: ROUNDS }, () => ({ computer, previous: 4, again: 4, fixed: 4, candidate: 4 * Math.exp(change) })))
  const own = perComputer(all)
  assert.equal(own.length, 4)
  own.forEach((computer: Round, i: number) => assert.ok(Math.abs(Math.log(computer.candidate / 4) - changes[i]!) < 1e-9))
  assert.deepEqual(judge(all).sinceFixed, difference(own, ['fixed'], ['candidate']))
  assert.ok(judge(all).sinceFixed.low < difference(all, ['fixed'], ['candidate']).low)
})

test('no growth is found where versions differ by chance', () => {
  assert.equal(judge(rounds()).verdict, 'fine')
  assert.equal(judge(rounds({ candidate: 4.02 })).verdict, 'fine')
  assert.equal(judge(rounds({ candidate: 3.6 })).verdict, 'fine')
})

test('growth that is certain but small is said, and does not count as none', () => {
  const small = judge(rounds({ candidate: 4.16 }))
  assert.ok(small.sinceFixed.low > 0 && small.sinceFixed.low < 3)
  assert.equal(small.verdict, 'grew')
  assert.match(reportLines(rounds({ candidate: 4.16 }), { previous: 'v1.1.0', candidate: 'v1.2.0', fixed: 'v1.0.0' }).join('\n'), /Grew a little/)
})

test('growth since the previous version is looked into, and so is growth that added up', () => {
  assert.equal(judge(rounds({ candidate: 4.4 })).verdict, 'look')
  const slowly = judge(rounds({ previous: 4.3, again: 4.3, candidate: 4.4 }))
  assert.ok(slowly.sincePrevious.low < 3)
  assert.equal(slowly.verdict, 'look')
})

test('when the same version differs from itself, all else says nothing', () => {
  for (const again of [3.6, 4.4]) assert.equal(judge(rounds({ again, candidate: 6 })).verdict, 'measure-again')
  assert.match(reportLines(rounds({ again: 4.4 }), { previous: 'v1.1.0', candidate: 'v1.2.0', fixed: 'v1.0.0' }).join('\n'), /Measure again[^]*v1\.1\.0 with itself[^]*v1\.0\.0 to v1\.2\.0/)
})

test('a part of the work that grew is told apart from those that did not', () => {
  const versions = { previous: 'v1.1.0', candidate: 'v1.2.0', fixed: 'v1.0.0' }
  const read = readings(8).map((reading) => ({ ...reading, parts: { script: 9.5, style: reading.name === 'candidate' ? 3.3 : 3, layout: 2.8 } }))
  const lines = partLines(read, 8, versions)
  assert.match(lines.join('\n'), /Running scripts \| 9\.5 ms \| 0\.0%[^]*Working out styles \| 3\.3 ms \| \+10\.0% \(\+10\.0% to \+10\.0%\) \| \+10\.0%[^]*Laying out/)
  // Readings of before the parts were read, or with one missing, have the total alone.
  assert.deepEqual(partLines(readings(8), 8, versions), [])
  assert.deepEqual(partLines(read.with(3, { ...read[3]!, parts: { ...read[3]!.parts, layout: 0 } }), 8, versions), [])
})

test('one chat with the whole width is judged apart from four side by side, and is not left out', () => {
  const versions = { previous: 'v1.1.0', candidate: 'v1.2.0', fixed: 'v1.0.0' }
  // Heavier only where there is the whole width.
  const both = LAYOUTS.flatMap((chats: number) => readings(8).map((r) => ({ ...r, chats, cpu: chats === 1 && r.name === 'candidate' ? 5 : 4 })))
  const [four, one] = report(both, 8, versions).split('## CPU while one conversation grows')
  assert.match(four!, /No growth found/)
  assert.match(one!, /Stop and look/)
  assert.throws(() => report(both.filter(({ chats }: { chats: number }) => chats === 4), 8, versions), /Expected 32/)
})

test('only the readings settled beforehand are judged: none missing, none added', () => {
  assert.equal(completeRounds(readings(8), 8).length, 32)
  assert.throws(() => completeRounds(readings(7), 8), /Expected 32/)
  assert.throws(() => completeRounds(readings(9), 8), /Expected 32/)
  assert.throws(() => completeRounds(readings(8).slice(1), 8), /Expected 32/)
  assert.throws(() => completeRounds([...readings(8), readings(1)[0]], 8), /two readings/)
  assert.throws(() => completeRounds(readings(1).map((r) => ({ ...r, cpu: 0 })), 1), /says nothing/)
})
