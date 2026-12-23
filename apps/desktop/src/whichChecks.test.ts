// The end-to-end checks named for a change (e2e/which-checks.mjs): on this repository's own files.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
// @ts-expect-error a script, with no types of its own
import { changedTogether, checksFor } from '../e2e/which-checks.mjs'

const root = join(import.meta.dirname, '..', '..', '..')
const code = (name: string) => `apps/desktop/src/${name}`
const check = (name: string) => `apps/desktop/e2e/${name}.e2e.mjs`
const names = (files: string[], merges: string[][] = []) => [...(checksFor(root, files, merges) as Map<string, string>).keys()]

test('what the phone’s page loads is checked on the phone, in the app’s own files too', () => {
  assert.deepEqual(names([code('renderer/src/farLinks.ts')]), ['mobile'])
  assert.deepEqual(names(['packages/core/src/mobile.ts']), ['mobile'])
  assert.deepEqual(names([code('renderer/src/App.tsx')]), [])
  assert.deepEqual(names(['README.md']), [])
})

test('a check that changed is run, and those that use a helper that did', () => {
  assert.deepEqual(names([check('terminal'), check('gone')]), ['terminal'])
  assert.ok(names(['apps/desktop/e2e/standInRelay.mjs']).includes('mobile-relay'))
  // Used by nearly all of them: it says nothing about which.
  assert.deepEqual(names(['apps/desktop/e2e/testData.mjs']), [])
})

test('those changed with the same files before come first, whatever else changes often', () => {
  const [a, b] = [code('main/a.ts'), code('main/b.ts')]
  const merges = [[a, check('terminal')], [a, check('terminal'), check('chat')], [b, check('chat')], [b, check('chat')], [b, check('chat')]]
  assert.deepEqual(changedTogether([a], merges), ['terminal', 'chat'])
  // A merge of very many files says nothing about which belong together.
  assert.deepEqual(changedTogether([a], [[a, check('files'), ...Array.from({ length: 40 }, (_, i) => code(`main/${i}.ts`))]]), [])
})
