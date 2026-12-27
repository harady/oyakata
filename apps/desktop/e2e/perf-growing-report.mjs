// What a comparison of growing conversations says (see perf-growing.mjs), from the readings of all its
// computers: `node e2e/perf-growing-report.mjs <folder of their files> <computers>`.
//
// The previous version is measured twice, as if it were two. When those two differ by more than
// chance, so could any others: the comparison says nothing and is made again. How many readings
// there are is settled beforehand, and a set with one missing or one too many is turned away, so
// that nobody goes on measuring until the numbers please.

import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** How many chats are shown: four side by side, and one with the whole width. Each is judged on its own. */
export const LAYOUTS = [4, 1]
export const ROUNDS = 4
export const SECONDS = 75
/** The order in each round: over the four, each stands once in each place and follows each other once. */
export const ORDERS = [
  ['previous', 'again', 'fixed', 'candidate'],
  ['again', 'candidate', 'previous', 'fixed'],
  ['candidate', 'fixed', 'again', 'previous'],
  ['fixed', 'previous', 'candidate', 'again'],
]
/** Growth in percent that even the low end of the range must exceed to be looked into. */
export const LOOK_AT = 3

/** Student's t for a range of 95%, from its usual expansion (within 1% from 4 degrees up). */
function t95(degrees) {
  const z = 1.95996
  return z + (z ** 3 + z) / (4 * degrees) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * degrees ** 2) + (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / (384 * degrees ** 3)
}

const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length

/** How much more `to` uses than `from` in percent, with its 95% range, from the difference within each of `rounds` (or of computers: see perComputer). */
export function difference(rounds, from, to) {
  const level = (round, names) => mean(names.map((name) => Math.log(round[name])))
  const changes = rounds.map((round) => level(round, to) - level(round, from))
  const middle = mean(changes)
  const deviation = Math.sqrt(changes.reduce((sum, change) => sum + (change - middle) ** 2, 0) / (changes.length - 1))
  const reach = (t95(changes.length - 1) * deviation) / Math.sqrt(changes.length)
  const [change, low, high] = [middle, middle - reach, middle + reach].map((value) => (Math.exp(value) - 1) * 100)
  return { change, low, high }
}

/** The rounds of all `computers`, each with its computer and a reading above zero of each version; throws when any is missing or too many. */
export function completeRounds(readings, computers) {
  const rounds = new Map()
  for (const { computer, round, name, cpu } of readings) {
    const key = `${computer}/${round}`
    const got = rounds.get(key) ?? { computer }
    if (name in got) throw new Error(`Computer ${computer} has two readings of "${name}" in round ${round}.`)
    if (!ORDERS[0].includes(name) || !(cpu > 0)) throw new Error(`Computer ${computer} has a reading that says nothing in round ${round}: ${name} ${cpu}.`)
    rounds.set(key, { ...got, [name]: cpu })
  }
  const whole = [...rounds.values()].filter((round) => ORDERS[0].every((name) => name in round))
  const wanted = computers * ROUNDS
  if (rounds.size !== wanted || whole.length !== wanted) throw new Error(`Expected ${wanted} whole rounds, but there are ${whole.length} of ${rounds.size}. Measure all of it again.`)
  return whole
}

/**
 * One reading of each version for each computer, the average of its rounds. Rounds on the same computer
 * are not independent, so the range must come from how much the computers differ, not from all the rounds.
 */
export function perComputer(rounds) {
  return [...new Set(rounds.map(({ computer }) => computer))].map((computer) => {
    const own = rounds.filter((round) => round.computer === computer)
    return Object.fromEntries(ORDERS[0].map((name) => [name, Math.exp(mean(own.map((round) => Math.log(round[name]))))]))
  })
}

export function judge(rounds) {
  const computers = perComputer(rounds)
  const same = difference(computers, ['previous'], ['again'])
  const sincePrevious = difference(computers, ['previous', 'again'], ['candidate'])
  const sinceFixed = difference(computers, ['fixed'], ['candidate'])
  const low = Math.max(sincePrevious.low, sinceFixed.low)
  const verdict = same.low > 0 || same.high < 0 ? 'measure-again' : low > LOOK_AT ? 'look' : low > 0 ? 'grew' : 'fine'
  return { same, sincePrevious, sinceFixed, verdict }
}

const WORDS = {
  'measure-again': '**Measure again.** The same version measured twice differs by more than chance, so the other lines say nothing. Measure all of it again from the start; do not add to it.',
  look: `**Stop and look.** Even the low end of a range is above +${LOOK_AT}%.`,
  grew: `**Grew a little.** The low end of a range is above 0, but of none above +${LOOK_AT}%. This does not hold up a release; look for the cause after.`,
  fine: '**No growth found.** The low end of neither range is above 0.',
}

/** What the page spends its time on, in milliseconds a second (see perf-load.mjs). */
const PARTS = { script: 'Running scripts', style: 'Working out styles', layout: 'Laying out' }

/**
 * The same comparison for each part of the page's work. The parts swing less than their total, so one can
 * show what the total hides: it says where to look, and is not judged. Nothing where they were not read.
 */
export function partLines(readings, computers, versions) {
  if (!readings.every(({ parts }) => parts && Object.keys(PARTS).every((part) => parts[part] > 0))) return []
  const [previous, candidate, fixed] = [versions.previous, versions.candidate, versions.fixed].map(short)
  return [
    '',
    'Where its time goes, with the 95% range (this is not judged; it says where to look):',
    '',
    `| Part | ${candidate}, a second | ${previous} to ${candidate} | ${fixed} to ${candidate} |`,
    '| --- | ---: | ---: | ---: |',
    ...Object.entries(PARTS).map(([part, label]) => {
      const own = perComputer(completeRounds(readings.map((reading) => ({ ...reading, cpu: reading.parts[part] })), computers))
      const cell = ({ change, low, high }) => `${signed(change)} (${signed(low)} to ${signed(high)})`
      return `| ${label} | ${mean(own.map((computer) => computer.candidate)).toFixed(1)} ms | ${cell(difference(own, ['previous', 'again'], ['candidate']))} | ${cell(difference(own, ['fixed'], ['candidate']))} |`
    }),
  ]
}

const short = (ref) => ref.replace(/^([0-9a-f]{7})[0-9a-f]{33}$/, '$1')
const signed = (value) => `${value > 0 ? '+' : ''}${value.toFixed(1)}%`

export function reportLines(rounds, versions, chats = 4) {
  const { same, sincePrevious, sinceFixed, verdict } = judge(rounds)
  const [previous, candidate, fixed] = [versions.previous, versions.candidate, versions.fixed].map(short)
  const row = (label, { change, low, high }) => `| ${label} | ${signed(change)} | ${signed(low)} to ${signed(high)} |`
  return [
    chats === 1 ? '## CPU while one conversation grows, with the whole width' : '## CPU while four conversations grow side by side',
    '',
    WORDS[verdict],
    '',
    '| Compared | Change | 95% range |',
    '| --- | ---: | ---: |',
    row(`${previous} with itself`, same),
    row(`${previous} to ${candidate}`, sincePrevious),
    row(`${fixed} to ${candidate}`, sinceFixed),
    '',
    `${perComputer(rounds).length} computers, each with ${ROUNDS} rounds of ${SECONDS} seconds for each version. The ranges come from the average of each computer.`,
  ]
}

/** The whole report: each layout on its own, and none of them missing. */
export function report(readings, computers, versions) {
  return LAYOUTS.map((chats) => {
    const own = readings.filter((reading) => reading.chats === chats)
    return [...reportLines(completeRounds(own, computers), versions, chats), ...partLines(own, computers, versions)].join('\n')
  }).join('\n\n')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [folder, computers] = process.argv.slice(2)
  const files = readdirSync(folder, { recursive: true }).filter((name) => name.endsWith('.json')).map((name) => JSON.parse(readFileSync(join(folder, name), 'utf8')))
  if (!files.length) throw new Error(`No readings in ${folder}.`)
  if (new Set(files.map(({ versions }) => JSON.stringify(versions))).size > 1) throw new Error('The computers measured different versions.')
  const readings = files.flatMap((file) => file.readings)
  console.log(report(readings, Number(computers), files[0].versions))
}
