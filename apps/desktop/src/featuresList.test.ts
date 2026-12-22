import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Most changes add a bullet to docs/features.md, and a merge can keep a bullet both as it was and as
// it became: nothing else would notice.
test('no feature is listed twice', () => {
  const bullets = readFileSync(new URL('../../../docs/features.md', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => l.startsWith('- '))
  assert.ok(bullets.length > 100)
  const seen = new Map<string, string>()
  for (const bullet of bullets) {
    const start = bullet.slice(0, 60)
    assert.equal(seen.get(start), undefined, `these begin the same:\n${seen.get(start)}\n${bullet}`)
    seen.set(start, bullet)
  }
})
