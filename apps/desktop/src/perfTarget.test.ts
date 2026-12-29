import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-expect-error The checks' scripts are plain JavaScript.
import { perfTarget } from '../e2e/perf-target.mjs'

const NAMES = ['OYAKATA_PERF_APP_DIR', 'OYAKATA_PERF_UNPACKED_EXE', 'OYAKATA_HOST_RUNTIME'] as const

/** What a performance fixture starts, with these variables set and the others unset. */
function targetWith(vars: Partial<Record<(typeof NAMES)[number], string>>, appDir: string) {
  const before = NAMES.map((name) => [name, process.env[name]] as const)
  for (const name of NAMES) delete process.env[name]
  Object.assign(process.env, vars)
  try {
    return perfTarget(appDir, appDir)
  } finally {
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

test('builds compared side by side run the session host from the program itself, and others do not', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perf-target-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'node_modules', 'electron'), { recursive: true })
  writeFileSync(join(dir, 'package.json'), '{}')
  writeFileSync(join(dir, 'node_modules', 'electron', 'index.js'), "module.exports = 'the program'")

  const compared = targetWith({ OYAKATA_PERF_APP_DIR: dir }, 'elsewhere')
  assert.equal(compared.executablePath, 'the program')
  assert.equal(compared.env.OYAKATA_HOST_RUNTIME, '0')
  // As perf-compare.mjs passes it for an unpacked build, and as it is when one build is measured alone.
  assert.equal(targetWith({ OYAKATA_PERF_APP_DIR: '' }, dir).env.OYAKATA_HOST_RUNTIME, undefined)
  if (process.platform === 'win32') {
    const unpacked = targetWith({ OYAKATA_PERF_APP_DIR: '', OYAKATA_PERF_UNPACKED_EXE: 'unpacked.exe' }, dir)
    assert.equal(unpacked.executablePath, 'unpacked.exe')
    assert.equal(unpacked.env.OYAKATA_HOST_RUNTIME, undefined)
  }
})
