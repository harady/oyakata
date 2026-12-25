// The settings search finds a setting by the list of names in settings.tsx: one that marks its row
// as a place to jump to, and is not in the list, cannot be found.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

test('every setting marked as a place to jump to can be searched for', () => {
  const source = readFileSync(new URL('./renderer/src/settings.tsx', import.meta.url), 'utf8')
  const from = source.indexOf('const SETTING_NAMES')
  const names = source.slice(from, source.indexOf('const searchText', from))
  // With the Agents group, which has a file of its own.
  const rows = source + readFileSync(new URL('./renderer/src/settingsAgents.tsx', import.meta.url), 'utf8')
  const marked = [...rows.matchAll(/settingTarget\('([a-z-]+)'\)/g)].map((m) => m[1]!)
  assert.ok(marked.length > 30, String(marked.length))
  // Shell's row is listed with the other programs, by their ids.
  const listed = (id: string) => id === 'agent-shell' || names.includes(`'${id}':`) || new RegExp(`\\n\\s+${id}:`).test(names)
  assert.deepEqual(marked.filter((id) => !listed(id)), [])
})
