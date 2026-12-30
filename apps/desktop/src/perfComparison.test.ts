import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error The checks' scripts are plain JavaScript.
import { comparisonRow, hungStartsRow } from '../e2e/perf-comparison.mjs'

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
  assert.equal(hungStartsRow(0, 0), '| Starts that hung, made again | 0 | 0 | 0 |  |')
  assert.equal(hungStartsRow(2, 1), '| Starts that hung, made again | 2 | 1 | -1 |  |')
  assert.equal(hungStartsRow(1, 3), '| Starts that hung, made again | 1 | 3 | +2 | **More in the candidate** |')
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
