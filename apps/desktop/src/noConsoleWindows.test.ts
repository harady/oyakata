// Every program the app (and its session host) starts goes through shared/hiddenChild.ts, which
// starts it with no console window (see there for why). This keeps it so: node:child_process's
// functions and Electron's utilityProcess are not used anywhere else. (Only types may be taken
// from node:child_process.)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { spawnHidden, spawnSyncHidden } from './shared/hiddenChild.ts'

const root = import.meta.dirname
const helper = join(root, 'shared', 'hiddenChild.ts')

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = join(dir, d.name)
    if (d.isDirectory()) return sources(full)
    return /\.(ts|tsx|mts|cts)$/.test(d.name) && !d.name.endsWith('.test.ts') ? [full] : []
  })
}

test('only shared/hiddenChild.ts starts programs', () => {
  const bad: string[] = []
  const files = sources(root)
  for (const file of files) {
    if (file === helper) continue
    const name = file.slice(root.length + 1).split(sep).join('/')
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        const typeOnly = /^\s*import\s+type\b/.test(line)
        if (!typeOnly && /(['"])(node:)?child_process\1/.test(line)) bad.push(`${name}:${i + 1} uses node:child_process (start programs with shared/hiddenChild.ts)`)
        if (/\butilityProcess\b/.test(line)) bad.push(`${name}:${i + 1} uses utilityProcess (its standard streams are inherited by default)`)
      })
  }
  // It looked where it is meant to (main, the host, shared).
  assert.ok(files.some((f) => f.includes(`${sep}host${sep}`)) && files.some((f) => f.includes(`${sep}main${sep}`)))
  assert.deepEqual(bad, [])
})

test('a program may not be given the app’s own standard streams', () => {
  assert.throws(() => spawnHidden(process.execPath, ['-e', ''], { stdio: 'inherit' as never }), /may not inherit/)
  assert.throws(() => spawnSyncHidden(process.execPath, ['-e', ''], { stdio: ['ignore', 1, 'ignore'] as never }), /may not inherit/)
  const ran = spawnSyncHidden(process.execPath, ['-e', 'process.stdout.write("ok")'], { stdio: ['ignore', 'pipe', 'ignore'] })
  assert.equal(String(ran.stdout), 'ok')
})
