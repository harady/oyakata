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
/**
 * The order of a round on a computer. Each computer starts at another of ORDERS, so that what comes first on
 * a computer, which is still a little higher than the rest, falls on each version as often.
 */
export const orderOf = (computer, round) => ORDERS[(computer + round) % ORDERS.length]
/**
 * How the conversations grow (see perf-load.mjs), each judged on its own. `stop` is the growth in percent that
 * even the low end of a range must exceed to stop a release; `sinceFixed` says if growth since the version
 * that stays the same counts too. A turn a second is far more than anyone sends: it is not what a release is
 * judged by, but stops one far heavier there, which would otherwise go unseen.
 */
export const SCENES = {
  working: { title: 'As agents work', says: "Each conversation grows by an answer a second as its agent stays at work, and its turn ends once a minute, with a message of the person's.", stop: 3, sinceFixed: true },
  busy: { title: 'A message a second', says: "Each conversation grows by a whole turn a second, a message of the person's in each.", stop: 10, sinceFixed: false },
}

/**
 * How wide a judged range may be, from its low end to its high end in points, and still say that nothing grew
 * past the line. Since only the low end stops a release, a wide one would let real growth through. In the 30
 * comparisons made before this was settled the judged ranges were 2 to 5 wide in the middle and 9.4 at most, but for one of 36,
 * which three readings far below the rest had made.
 */
export const WIDEST = 10

/**
 * In how many of its looks the marks of the agents at work must have moved for a reading to count (see
 * perf-load.mjs). A turn that ends leaves one or two without them. One below it is not of what is measured: it is
 * made again at once, whichever version it is of and whatever it came out at, `TRIES` times in all at most.
 */
export const MOVING = 0.85
export const TRIES = 3

/**
 * What perf-load.mjs says, in a line of its own, when the app made its window anew as never drawn (see
 * main/notDrawn.ts) and the page measured went with it: no reading, and not of what is measured either.
 */
export const WINDOW_MADE_ANEW = 'PERF-LOAD-WINDOW-MADE-ANEW'
/** The exit code it ends with then. */
export const WINDOW_MADE_ANEW_CODE = 3

/** What a run of perf-load.mjs gave: a reading, its window made anew, or (null) a failure. */
export function outcomeOf({ status, stdout = '' }) {
  if (status === WINDOW_MADE_ANEW_CODE && stdout.split(/\r?\n/).includes(WINDOW_MADE_ANEW)) return { windowMadeAnew: true }
  const sample = /^PERF-LOAD-SAMPLE\t(.*)$/m.exec(stdout)
  return status === 0 && sample ? JSON.parse(sample[1]) : null
}

/**
 * A reading that counts, with how many before it were made again: `madeAgain` as the agents' marks stood still
 * (see MOVING), `windowMadeAnew` as the app made its window anew. Each at most `TRIES` times in all; a failure of
 * any other kind is one. `once` gives an outcome (see outcomeOf), or throws.
 */
export function measureCounting(once, scene, say = console.log) {
  let madeAgain = 0
  let windowMadeAnew = 0
  for (;;) {
    const reading = once()
    if (reading.windowMadeAnew) {
      if (++windowMadeAnew >= TRIES) throw new Error(`The app made its window anew, as never drawn, in ${TRIES} readings: the page measured went with it each time.`)
      say('Made again: the app made its window anew, as never drawn, and the page measured went with it')
      continue
    }
    if (scene !== 'working' || reading.moving >= MOVING) return { ...reading, madeAgain, windowMadeAnew }
    say(`Made again: the agents' marks moved in only ${Math.round(reading.moving * 100)}% of the looks (${reading.growingCpu.toFixed(2)}% of one core)`)
    if (++madeAgain >= TRIES) throw new Error(`The agents' marks stood still in ${TRIES} readings in a row: the page was not drawn, they were out of view, or the computer asks for less motion.`)
  }
}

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

export function judge(rounds, scene = 'working') {
  const computers = perComputer(rounds)
  const same = difference(computers, ['previous'], ['again'])
  const sincePrevious = difference(computers, ['previous', 'again'], ['candidate'])
  const sinceFixed = difference(computers, ['fixed'], ['candidate'])
  const { stop, sinceFixed: both } = SCENES[scene]
  const judged = both ? [sincePrevious, sinceFixed] : [sincePrevious]
  const low = Math.max(...judged.map((range) => range.low))
  // One that is wide but wholly below the line still says that nothing grew past it.
  const unclear = judged.some((range) => range.high - range.low > WIDEST && range.high > stop)
  const verdict = same.low > 0 || same.high < 0 ? 'measure-again' : low > stop ? 'look' : unclear ? 'unclear' : low > 0 ? 'grew' : 'fine'
  return { same, sincePrevious, sinceFixed, verdict }
}

/** What the verdict says, in the words of the scene: of one range, or of two. */
function words(verdict, scene) {
  const { stop, sinceFixed } = SCENES[scene]
  const [a, none] = sinceFixed ? ['a range', 'neither range'] : ['the range since the previous version', 'that range']
  return {
    'measure-again': '**Measure again.** In this scene the same version measured twice differs by more than chance, so its other lines say nothing. Measure it again from the start and read this scene only; do not add to it. What the other scene says stands.',
    look: `**Stop and look.** Even the low end of ${a} is above +${stop}%.`,
    unclear: `**Cannot tell.** A judged range is more than ${WIDEST} points wide and reaches above +${stop}%: growth past the line could be in it. This is not a pass. Find the readings that are far from the rest and why, then measure this scene again from the start.`,
    grew: `**Grew a little.** The low end of ${a} is above 0, but not above +${stop}%. This does not hold up a release${sinceFixed ? '; look for the cause after' : ''}.`,
    fine: `**No growth found.** The low end of ${none} is not above 0.`,
  }[verdict]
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

export function reportLines(rounds, versions, chats = 4, scene = 'working') {
  const { same, sincePrevious, sinceFixed, verdict } = judge(rounds, scene)
  const [previous, candidate, fixed] = [versions.previous, versions.candidate, versions.fixed].map(short)
  const row = (label, { change, low, high }) => `| ${label} | ${signed(change)} | ${signed(low)} to ${signed(high)} |`
  return [
    `## ${SCENES[scene].title}: ${chats === 1 ? 'CPU while one conversation grows, with the whole width' : 'CPU while four conversations grow side by side'}`,
    '',
    words(verdict, scene),
    '',
    '| Compared | Change | 95% range |',
    '| --- | ---: | ---: |',
    row(`${previous} with itself`, same),
    row(`${previous} to ${candidate}`, sincePrevious),
    row(`${fixed} to ${candidate}${SCENES[scene].sinceFixed ? '' : ' (not judged here)'}`, sinceFixed),
    '',
    `${SCENES[scene].says} ${perComputer(rounds).length} computers, each with ${ROUNDS} rounds of ${SECONDS} seconds for each version. The ranges come from the average of each computer.`,
  ]
}

/** Which versions had readings that did not count and were made again, as a version may bring that about itself. Nothing when none had. */
export function madeAgainLines(readings, versions) {
  const names = { previous: [versions.previous, 'previous', 'again'], candidate: [versions.candidate, 'candidate'], fixed: [versions.fixed, 'fixed'] }
  const counts = Object.values(names).map(([ref, ...of]) => [short(ref), readings.filter(({ name }) => of.includes(name)).reduce((sum, { madeAgain = 0 }) => sum + madeAgain, 0)])
  const anew = Object.values(names).map(([ref, ...of]) => [short(ref), readings.filter(({ name }) => of.includes(name)).reduce((sum, { windowMadeAnew = 0 }) => sum + windowMadeAnew, 0)])
  return [
    ...(counts.every(([, count]) => count === 0) ? [] : ['', `Readings made again, as the agents' marks stood still on the page: ${counts.map(([ref, count]) => `${ref} ${count}`).join(', ')}. If it is only one version, look for why.`]),
    ...(anew.every(([, count]) => count === 0) ? [] : ['', `Readings made again, as the app made its window anew as never drawn: ${anew.map(([ref, count]) => `${ref} ${count}`).join(', ')}. A version without that never does; if one with it does often, look for why.`]),
  ]
}

/** The whole report of a scene: each layout on its own, and none of them missing. */
export function report(readings, computers, versions, scene = 'working') {
  return LAYOUTS.map((chats) => {
    const own = readings.filter((reading) => reading.chats === chats)
    return [...reportLines(completeRounds(own, computers), versions, chats, scene), ...partLines(own, computers, versions), ...madeAgainLines(own, versions)].join('\n')
  }).join('\n\n')
}

/** The report of all scenes from the files of all computers, `computers` to each scene; none may be missing. */
export function reportFiles(files, computers) {
  if (!files.length) throw new Error('No readings.')
  if (new Set(files.map(({ versions }) => JSON.stringify(versions))).size > 1) throw new Error('The computers measured different versions.')
  return Object.keys(SCENES).map((scene) => {
    const own = files.filter((file) => file.scene === scene)
    if (!own.length) throw new Error(`No readings of the scene "${scene}". Measure all of it again.`)
    return report(own.flatMap((file) => file.readings), computers, files[0].versions, scene)
  }).join('\n\n')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [folder, computers] = process.argv.slice(2)
  const files = readdirSync(folder, { recursive: true }).filter((name) => name.endsWith('.json')).map((name) => JSON.parse(readFileSync(join(folder, name), 'utf8')))
  console.log(reportFiles(files, Number(computers)))
}
