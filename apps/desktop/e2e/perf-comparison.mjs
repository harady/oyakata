const CHANGE_THRESHOLD = 20
const IDLE_CPU_LIMIT = 0.2
const MIN_RANGE_RUNS = 5

function summarize(samples, key) {
  const values = samples.map((sample) => sample[key]).sort((a, b) => a - b)
  const middle = Math.floor(values.length / 2)
  const median = values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2
  return { min: values[0], median, max: values.at(-1) }
}

/** How many starts of a build hung (each as it was seen), and in how many the app made the window anew. */
export function hungStarts(seen) {
  const anew = seen.filter(({ windowMadeAnew }) => windowMadeAnew).length
  return `${seen.length}${anew ? ` (${anew} with the window made anew)` : ''}`
}

/** The starts of each build that hung and were made again: a row of the same table. */
export function hungStartsRow(previous, candidate) {
  const more = candidate.length - previous.length
  return `| Starts that hung, made again | ${hungStarts(previous)} | ${hungStarts(candidate)} | ${more > 0 ? '+' : ''}${more} | ${more > 0 ? '**More in the candidate**' : ''} |`
}

// A start over this many times the ordinary one is a slow one, of the computer and not of the build.
const SLOW_START = 1.5

/**
 * Starts sorted into ordinary and slow ones. The ordinary one is taken from the faster quarter, as
 * a computer can go over to a state where every start takes two to four times as long.
 */
export function sortStarts(times) {
  const sorted = [...times].sort((a, b) => a - b)
  const limit = SLOW_START * sorted[Math.floor(sorted.length / 4)]
  return { ordinary: sorted.filter((ms) => ms <= limit), slow: sorted.filter((ms) => ms > limit) }
}

/**
 * What starts alone show, a row for each computer and the average of their changes. Each of
 * `computers` holds { candidateFirst, previous, candidate }, a build's { first, later, hung }, `hung` the starts that hung as they were seen.
 */
export function startsReport(computers) {
  const middle = (times) => summarize(times.map((ms) => ({ ms })), 'ms').median
  const signed = (change) => `${change > 0 ? '+' : ''}${change.toFixed(1)}%`
  const lines = []
  for (const [kind, title] of [['first', 'First startup of a data folder'], ['later', 'Later startup']]) {
    lines.push(`### ${title}`, '', '| Computer | Measured first | Previous | Candidate | Change | Slow starts, previous | Slow starts, candidate |', '| --- | --- | ---: | ---: | ---: | ---: | ---: |')
    const changes = computers.map(({ candidateFirst, previous, candidate }, index) => {
      const [from, to] = [sortStarts(previous[kind]), sortStarts(candidate[kind])]
      const change = (middle(to.ordinary) / middle(from.ordinary) - 1) * 100
      const slow = ({ ordinary, slow }) => `${slow.length} of ${ordinary.length + slow.length}`
      lines.push(`| ${index + 1} | ${candidateFirst ? 'Candidate' : 'Previous'} | ${middle(from.ordinary).toFixed(0)} ms | ${middle(to.ordinary).toFixed(0)} ms | ${signed(change)} | ${slow(from)} | ${slow(to)} |`)
      return change
    })
    lines.push('', `**${signed(changes.reduce((sum, change) => sum + change, 0) / changes.length)}**, the average of ${changes.length === 1 ? 'one computer' : `${changes.length} computers`}. Slow starts are left out of it.`, '')
  }
  const hung = (side) => hungStarts(computers.flatMap((computer) => computer[side].hung))
  lines.push(`Starts that hung and were made again: ${hung('previous')} of the previous build, ${hung('candidate')} of the candidate.`)
  return lines.join('\n')
}

/** Compare the two builds in this run, without consulting the saved baselines. */
export function comparisonRow([key, label, unit], previous, candidate) {
  const from = summarize(previous, key)
  const to = summarize(candidate, key)
  const change = from.median ? (to.median / from.median - 1) * 100 : to.median ? null : 0
  const difference = change === null ? '—' : `${change > 0 ? '+' : ''}${change.toFixed(1)}%`
  const idle = key === 'idleCpu'
  let note = ''
  if (idle) {
    // Relative changes near zero can look large even when the readings overlap.
    const enoughRuns = previous.length >= MIN_RANGE_RUNS && candidate.length >= MIN_RANGE_RUNS
    if (to.median > IDLE_CPU_LIMIT || (enoughRuns && to.min > from.max)) note = 'Heavier'
  } else if (change === null) {
    note = 'Above zero'
  } else if (Math.abs(change) > CHANGE_THRESHOLD + 1e-9) {
    note = change > 0 ? 'Heavier' : 'Lighter'
  }
  const format = (value) => unit === '%' ? `${value.toFixed(3)}%` : `${value.toFixed(1)} ${unit}`
  const cell = ({ median, min, max }) => idle ? `${format(median)} (${format(min)}–${format(max)})` : format(median)
  return `| ${label} | ${cell(from)} | ${cell(to)} | ${difference} | ${note} |`
}
