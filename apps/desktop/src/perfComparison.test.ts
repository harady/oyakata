import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error The checks' scripts are plain JavaScript.
import { comparisonRow, hungStartsRow, sortStarts, startsReport } from '../e2e/perf-comparison.mjs'

const idle = (previous: number[], candidate: number[]) => {
  const samples = (values: number[]) => values.map((idleCpu) => ({ idleCpu }))
  return comparisonRow(['idleCpu', 'Idle CPU', '%'], samples(previous), samples(candidate))
}

test('idle CPU shows both ranges and ignores a large relative increase when they overlap', () => {
  assert.equal(idle([0.07, 0.05, 0.12, 0.04, 0.05], [0.1, 0.09, 0.11, 0.13, 0.08]),
    '| Idle CPU | 0.050% (0.040%–0.120%) | 0.100% (0.080%–0.130%) | +100.0% |  |')
})

test('idle CPU marks five readings above the previous maximum even for a small increase', () => {
  const previous = [0.1, 0.102, 0.098, 0.101, 0.099]
  assert.match(idle(previous, [0.105, 0.11, 0.104, 0.103, 0.106]), /Heavier/)
  assert.doesNotMatch(idle(previous, [0.105, 0.11, 0.104, 0.102, 0.106]), /Heavier/)
  assert.doesNotMatch(idle([0, 0], [0.1, 0.1]), /Heavier|Above zero/)
})

test('idle CPU above 0.2% at the median is marked even with overlapping ranges', () => {
  const previous = [0.15, 0.16, 0.17, 0.18, 0.22]
  assert.match(idle(previous, [0.3, 0.19, 0.201, 0.18, 0.25]), /Heavier/)
  assert.doesNotMatch(idle(previous, [0.3, 0.19, 0.2, 0.18, 0.25]), /Heavier/)
})

test('starts that hung are counted for each build, and marked when the candidate has more', () => {
  const hung = { start: 'first' }
  const anew = { start: 'later', windowMadeAnew: true, came: true }
  assert.equal(hungStartsRow([], []), '| Starts that hung, made again | 0 | 0 | 0 |  |')
  assert.equal(hungStartsRow([hung, hung], [hung]), '| Starts that hung, made again | 2 | 1 | -1 |  |')
  assert.equal(hungStartsRow([hung], [hung, anew, anew]), '| Starts that hung, made again | 1 | 3 (2 with the window made anew) | +2 | **More in the candidate** |')
})

test('slow starts are told from ordinary ones by the faster quarter, also when most are slow', () => {
  assert.deepEqual(sortStarts([800, 7800, 790, 810]), { ordinary: [790, 800, 810], slow: [7800] })
  assert.deepEqual(sortStarts([2000, 600, 2100, 610, 2050, 620, 2200]), { ordinary: [600, 610, 620], slow: [2000, 2050, 2100, 2200] })
})

test('starts alone are reported for each computer, slow ones apart, with the average of the changes', () => {
  const build = (first: number[], later: number[], hung = 0) => ({ first, later, hung: Array.from({ length: hung }, () => ({ start: 'first' })) })
  const report: string = startsReport([
    { candidateFirst: false, previous: build([500, 5000, 500, 500], [400, 400]), candidate: build([550, 550, 550, 550], [400, 400], 1) },
    { candidateFirst: true, previous: build([1000, 1000, 1000, 1000], [800, 800], 2), candidate: build([1050, 1050, 9000, 1050], [880, 880]) },
  ])
  assert.ok(report.includes('| 1 | Previous | 500 ms | 550 ms | +10.0% | 1 of 4 | 0 of 4 |'), report)
  assert.ok(report.includes('| 2 | Candidate | 1000 ms | 1050 ms | +5.0% | 0 of 4 | 1 of 4 |'), report)
  assert.ok(report.includes('**+7.5%**, the average of 2 computers.'), report)
  assert.ok(report.includes('**+5.0%**, the average of 2 computers.'), report)
  assert.ok(report.endsWith('Starts that hung and were made again: 2 of the previous build, 1 of the candidate.'), report)
})

test('other metrics still mark only changes beyond twenty percent and preserve zero baselines', () => {
  const row = (key: string, unit: string, from: number, to: number) =>
    comparisonRow([key, key, unit], [{ [key]: from }], [{ [key]: to }])
  assert.equal(row('startMs', 'ms', 100, 120), '| startMs | 100.0 ms | 120.0 ms | +20.0% |  |')
  assert.match(row('memoryMb', 'MB', 100, 121), /Heavier/)
  assert.match(row('startMs', 'ms', 100, 79), /Lighter/)
  assert.doesNotMatch(row('growingCpu', '%', 8, 8), /Heavier/)
  assert.match(row('keyMs', 'ms', 0, 1), /Above zero/)
})
