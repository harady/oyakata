// Runs one part of the unit tests, for machines that run a part each at the same time (.github/workflows/ci.yml).
//
//   node scripts/unitTests.mjs <part> <parts>     such as 1 3
//
// The machine of part 1 also checks the types, tests the packages and builds: it gets fewer files.
//
// `pnpm test` runs all of them. Every test file is in exactly one part: one missing below only
// makes the parts less even.

import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { splitChecks } from '../e2e/groups.mjs'

/** The files that take long, most of them with real git: seconds on GitHub's Windows machine. Any other counts as one second. */
const SECONDS = {
  archiveRun: 10,
  changesBeforeTrust: 44,
  chatBigLoad: 12,
  conflictMarks: 23,
  farFolder: 21,
  farSession: 14,
  folderWatch: 19,
  ignoredFiles: 19,
  machineSessions: 10,
  mobileRemoved: 17,
  otherLoad: 21,
  outsideLinks: 22,
  projectWorktrees: 57,
  pullRequestWorktree: 15,
  submodules: 70,
  submodulesRemoved: 70,
  workLocationPlan: 21,
  worktreeHeld: 18,
  worktreeSubmodules: 54,
  worktreeUnseen: 29,
}

/** What else part 1's machine does, in the same seconds: about a minute, in which three files run at a time. */
const REST = { 'the rest': 190 }

const app = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The test files of each part, by path from the app's folder. */
export function unitTestParts(parts) {
  const names = readdirSync(join(app, 'src')).filter((name) => name.endsWith('.test.ts')).map((name) => name.slice(0, -'.test.ts'.length))
  const seconds = { ...Object.fromEntries(names.map((name) => [name, SECONDS[name] ?? 1])), ...REST }
  // The longest goes to the first part: that is the rest.
  return splitChecks(Object.keys(seconds), parts, seconds).map((part) => part.filter((name) => !(name in REST)).map((name) => `src/${name}.test.ts`))
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [part, parts] = process.argv.slice(2).map(Number)
  if (!Number.isInteger(part) || !Number.isInteger(parts) || part < 1 || part > parts) {
    console.error('Usage: node scripts/unitTests.mjs <part> <parts>')
    process.exit(2)
  }
  const files = unitTestParts(parts)[part - 1]
  console.log(`Part ${part} of ${parts}: ${files.length} test files`)
  const run = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--test', ...files], { cwd: app, stdio: 'inherit', windowsHide: true })
  if (run.error) console.error(run.error.message)
  process.exit(run.status ?? 1)
}
