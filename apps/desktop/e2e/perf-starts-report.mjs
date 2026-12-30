// What starts alone show over all the computers of a comparison (starts-comparison.yml):
//
//   node e2e/perf-starts-report.mjs <folder of the readings> <how many computers there must be>

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { startsReport } from './perf-comparison.mjs'

const [folder, count] = process.argv.slice(2)
const files = readdirSync(folder, { recursive: true }).filter((file) => file.endsWith('.json')).sort()
if (files.length !== Number(count)) throw new Error(`Expected the readings of ${count} computers, got ${files.length}.`)
console.log(startsReport(files.map((file) => JSON.parse(readFileSync(join(folder, file), 'utf8')))))
