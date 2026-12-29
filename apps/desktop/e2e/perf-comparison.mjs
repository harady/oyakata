const CHANGE_THRESHOLD = 20
const IDLE_CPU_LIMIT = 0.2
const MIN_RANGE_RUNS = 5

function summarize(samples, key) {
  const values = samples.map((sample) => sample[key]).sort((a, b) => a - b)
  const middle = Math.floor(values.length / 2)
  const median = values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2
  return { min: values[0], median, max: values.at(-1) }
}

/** How many starts of each build hung and were made again: a row of the same table. */
export function hungStartsRow(previous, candidate) {
  const more = candidate - previous
  return `| Starts that hung, made again | ${previous} | ${candidate} | ${more > 0 ? '+' : ''}${more} | ${more > 0 ? '**More in the candidate**' : ''} |`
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
