import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeVersion } from './main/claudeVersion.ts'

/** A program that fails the first time it is asked its version, and answers after that. */
function answersLater(): { dir: string; script: string } {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-claude-version-'))
  const script = join(dir, 'agent.mjs')
  writeFileSync(
    script,
    `import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const asked = join(import.meta.dirname, 'asked')
if (!existsSync(asked)) {
  writeFileSync(asked, '')
  process.exit(1)
}
console.log('2.1.348 (Claude Code)')
`,
  )
  return { dir, script }
}

test('a version that could not be read is asked again after a while, not only once the app starts again', async (t) => {
  const { dir, script } = answersLater()
  const ask = () => claudeVersion(process.execPath, [script], process.env, dir)
  t.mock.timers.enable({ apis: ['Date'] })
  assert.equal(await ask(), null)
  // Sessions started right after it do not each wait for it again.
  assert.equal(await ask(), null)
  t.mock.timers.tick(61_000)
  assert.equal(await ask(), '2.1.348 (Claude Code)')
  // One that answered is not asked again.
  t.mock.timers.tick(24 * 60 * 60_000)
  assert.equal(await ask(), '2.1.348 (Claude Code)')
})
