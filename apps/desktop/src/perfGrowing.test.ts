import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error The checks' scripts are plain JavaScript.
import { completeRounds, difference, judge, LAYOUTS, madeAgainLines, measureCounting, ORDERS, orderOf, outcomeOf, partLines, perComputer, report, reportFiles, reportLines, ROUNDS, WIDEST } from '../e2e/perf-growing-report.mjs'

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

test('on eight computers each version comes first on two, and a computer still has each order once', () => {
  const first = Array.from({ length: 8 }, (_, i) => orderOf(i + 1, 0)[0])
  for (const name of ORDERS[0]) assert.equal(first.filter((n: string) => n === name).length, 2)
  for (let computer = 1; computer <= 8; computer++) {
    const own = Array.from({ length: ROUNDS }, (_, round) => orderOf(computer, round))
    assert.deepEqual(new Set(own), new Set(ORDERS))
  }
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

test('a range too wide to rule out growth past the line is not a pass', () => {
  // Two computers on which the fixed version came out far lower in some rounds, as in a comparison of 0.5.3.
  const wide = rounds().map((round, i) => ([1, 2, 26].includes(i) ? { ...round, fixed: round.fixed / 3 } : round))
  const { sinceFixed, verdict } = judge(wide)
  assert.ok(sinceFixed.low < 0 && sinceFixed.high - sinceFixed.low > WIDEST)
  assert.equal(verdict, 'unclear')
  assert.match(reportLines(wide, { previous: 'v1.1.0', candidate: 'v1.2.0', fixed: 'v1.0.0' }).join('\n'), /Cannot tell[^]*more than 10 points wide[^]*This is not a pass/)
  // With a message a second the fixed version is not judged by, so its range does not matter.
  assert.equal(judge(wide, 'busy').verdict, 'fine')
  // Growth that is certain is said however wide the range, and so is a range wholly below the line.
  const by = (factor: number) => wide.map((round) => ({ ...round, fixed: round.fixed * factor }))
  assert.equal(judge(by(0.6)).verdict, 'look')
  assert.equal(judge(by(1.6)).verdict, 'fine')
})

test('readings that did not count are said, with the version they were of', () => {
  const versions = { previous: 'v1.1.0', candidate: 'v1.2.0', fixed: 'v1.0.0' }
  const none = readings(8).map((reading) => ({ ...reading, chats: 4, madeAgain: 0 }))
  assert.equal(madeAgainLines(none, versions).length, 0)
  // Files of before they were counted.
  assert.equal(madeAgainLines(readings(8), versions).length, 0)
  const some = none.map((reading, i) => ({ ...reading, madeAgain: reading.name === 'fixed' && i < 8 ? 1 : reading.name === 'again' && i < 4 ? 2 : 0 }))
  assert.match(madeAgainLines(some, versions).join('\n'), /stood still on the page: v1\.1\.0 2, v1\.2\.0 0, v1\.0\.0 2\./)
  const both = LAYOUTS.flatMap((chats: number) => some.map((reading) => ({ ...reading, chats, cpu: 4 })))
  assert.equal(report(both, 8, versions).match(/Readings made again/g)?.length, 2)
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
  const [four, one] = report(both, 8, versions).split('## As agents work: CPU while one conversation grows')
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

test('with a message a second, only growth well over that since the previous version stops a release', () => {
  // 0.4.1, heavier by a third there, is stopped; growth that only adds up since the fixed version is not.
  assert.equal(judge(rounds({ candidate: 5.36 }), 'busy').verdict, 'look')
  assert.equal(judge(rounds({ candidate: 4.32 }), 'busy').verdict, 'grew')
  assert.equal(judge(rounds({ candidate: 4.32 })).verdict, 'look')
  const addedUp = rounds({ previous: 5, again: 5, candidate: 5.2 })
  assert.equal(judge(addedUp).verdict, 'look')
  assert.equal(judge(addedUp, 'busy').verdict, 'grew')
  const versions = { previous: 'v1.1.0', candidate: 'v1.2.0', fixed: 'v1.0.0' }
  assert.match(reportLines(rounds({ candidate: 5.36 }), versions, 1, 'busy').join('\n'), /^## A message a second: CPU while one conversation grows[^]*Stop and look\.\*\* Even the low end of the range since the previous version is above \+10%[^]*v1\.0\.0 to v1\.2\.0 \(not judged here\)/)
})

test('each scene is reported on its own, under its name, and none is left out', () => {
  const versions = { previous: 'v1.1.0', candidate: 'v1.2.0', fixed: 'v1.0.0' }
  const files = ['working', 'busy'].flatMap((scene) => Array.from({ length: 8 }, (_, computer) => ({
    versions, scene,
    readings: LAYOUTS.flatMap((chats: number) => ORDERS.flatMap((order: string[], round: number) => order.map((name) => ({ computer, scene, chats, round, name, cpu: scene === 'busy' && name === 'candidate' ? 4.2 : 4 })))),
  })))
  const said = reportFiles(files, 8)
  assert.deepEqual(said.match(/^## .*/gm), [
    '## As agents work: CPU while four conversations grow side by side',
    '## As agents work: CPU while one conversation grows, with the whole width',
    '## A message a second: CPU while four conversations grow side by side',
    '## A message a second: CPU while one conversation grows, with the whole width',
  ])
  assert.match(said.split('## A message a second')[0]!, /No growth found/)
  assert.match(said.split('## A message a second')[1]!, /Grew a little[^]*not above \+10%\. This does not hold up a release\./)
  assert.throws(() => reportFiles(files.filter(({ scene }) => scene === 'working'), 8), /No readings of the scene "busy"/)
  assert.throws(() => reportFiles(files.slice(1), 8), /Expected 32/)
})

test('a reading whose window the app made anew is made again and counted; a failure of any other kind is one', () => {
  const sample = (reading: object) => ({ status: 0, stdout: `measuring\nPERF-LOAD-SAMPLE\t${JSON.stringify(reading)}\n` })
  assert.deepEqual(outcomeOf(sample({ growingCpu: 5, moving: 1 })), { growingCpu: 5, moving: 1 })
  assert.deepEqual(outcomeOf({ status: 3, stdout: 'page closed\r\nPERF-LOAD-WINDOW-MADE-ANEW\r\n' }), { windowMadeAnew: true })
  // Another failure, the line or the code alone, is none of that.
  assert.equal(outcomeOf({ status: 1, stdout: 'page closed\n' }), null)
  assert.equal(outcomeOf({ status: 1, stdout: 'PERF-LOAD-WINDOW-MADE-ANEW\n' }), null)
  assert.equal(outcomeOf({ status: 3, stdout: 'page closed\n' }), null)

  const said: string[] = []
  const runs = (...outcomes: object[]) => () => outcomes.shift()!
  const counted = measureCounting(runs({ windowMadeAnew: true }, { growingCpu: 5, moving: 0.5 }, { growingCpu: 6, moving: 1 }), 'working', (line: string) => said.push(line))
  assert.deepEqual(counted, { growingCpu: 6, moving: 1, madeAgain: 1, windowMadeAnew: 1 })
  assert.match(said[0]!, /made its window anew/)
  assert.throws(() => measureCounting(runs({ windowMadeAnew: true }, { windowMadeAnew: true }, { windowMadeAnew: true }), 'busy', () => {}), /made its window anew, as never drawn, in 3 readings/)
  assert.throws(() => measureCounting(() => { throw new Error('Measuring failed: 1') }, 'working', () => {}), /Measuring failed/)

  const versions = { previous: 'v1.1.0', candidate: 'v1.2.0', fixed: 'v1.0.0' }
  const none = readings(8).map((reading) => ({ ...reading, chats: 4, madeAgain: 0, windowMadeAnew: 0 }))
  const anew = none.map((reading, i) => ({ ...reading, windowMadeAnew: reading.name === 'candidate' && i < 8 ? 1 : 0 }))
  const lines = madeAgainLines(anew, versions).join('\n')
  assert.match(lines, /made its window anew as never drawn: v1\.1\.0 0, v1\.2\.0 2, v1\.0\.0 0\./)
  assert.doesNotMatch(lines, /stood still/)
})
