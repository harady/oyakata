// The end-to-end checks and the scripts are plain JavaScript that neither the type check nor the
// build reads: one with a name declared twice runs not a line, and is found out only when somebody
// runs it. Each is read here as Node reads it, and not run: all in one process, as `node --check`
// takes one file at a time and starting it for each takes over a minute on a busy computer.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

const desktop = join(import.meta.dirname, '..')
const FOLDERS = [join(desktop, 'e2e'), join(desktop, 'scripts'), join(desktop, '..', '..', 'scripts')]

const READ = `
const { SourceTextModule } = require('node:vm')
const { readFileSync } = require('node:fs')
const wrong = []
for (const file of JSON.parse(readFileSync(0, 'utf8'))) {
  try { new SourceTextModule(readFileSync(file, 'utf8'), { identifier: file }) } catch { wrong.push(file) }
}
console.log(JSON.stringify(wrong))`

/** What Node says of those it cannot read. Only `--check` says the line, so it is asked about those. */
function unreadable(files: string[]): string[] {
  const said = execFileSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', '-e', READ], { input: JSON.stringify(files), encoding: 'utf8', windowsHide: true })
  return (JSON.parse(said) as string[]).map((file) => spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', windowsHide: true }).stderr.split('\n    at ')[0]!)
}

test('Node can read every end-to-end check and script', () => {
  const files = FOLDERS.flatMap((folder) => readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.mjs')).map((name) => join(folder, name)))
  assert.ok(files.length > 200)
  assert.deepEqual(unreadable(files), [])
})
