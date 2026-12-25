// The readings of perf-real-repo.mjs of several builds side by side: the middle one of each action,
// with the least and the most.
//
//   node e2e/perf-real-repo-report.mjs <folder of <build>-<round>.json files> <build>...

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const [folder, ...builds] = process.argv.slice(2)
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const readings = Object.fromEntries(builds.map((b) => [b, readdirSync(folder).filter((f) => new RegExp(`^${b}-\\d+\\.json$`).test(f)).map((f) => JSON.parse(readFileSync(join(folder, f), 'utf8')).rows)]))
const labels = readings[builds[0]][0].map((r) => r.label)
for (const [key, title] of [['ms', 'How long it took, ms'], ['page', 'The window stood still, ms'], ['computer', 'Processor seconds of the computer'], ['peakMb', 'Most memory, MB']]) {
  console.log(`\n${title}: middle (least–most)\n\n| Action | ${builds.join(' | ')} |\n| --- | ${builds.map(() => '---:').join(' | ')} |`)
  for (const label of labels) {
    console.log(`| ${label} | ${builds.map((b) => {
      const rows = readings[b].map((all) => all.find((r) => r.label === label)).filter((r) => r && !r.failed)
      const values = rows.map((r) => (key === 'computer' ? r.machineCpu : r[key]))
      return values.length ? `${median(values)} (${Math.min(...values)}–${Math.max(...values)})${values.length < readings[b].length ? ` of ${values.length}` : ''}` : '-'
    }).join(' | ')} |`)
  }
}
