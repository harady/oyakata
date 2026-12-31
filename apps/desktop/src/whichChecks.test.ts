// The end-to-end checks named for a change (e2e/which-checks.mjs): on this repository's own files.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
// @ts-expect-error a script, with no types of its own
import { changedTogether, checksFor, replacedIn, textsIn } from '../e2e/which-checks.mjs'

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

test('words, classes and data- marks on the lines taken out are what a check may look for', () => {
  const found = [...(textsIn([
    "  <li className={`palette-title${on ? ' on' : ''}`} data-row-kind=\"a\">{t('Started by {name}', { name })}</li>",
    "  // t('Only said in a comment')",
    "  'Worktree': 'ワークツリー',",
  ]) as Map<string, RegExp>).keys()]
  assert.deepEqual(found.sort(), ['.palette-title', 'Started by', 'data-row-kind', 'ワークツリー'].sort())
})

test('a check that looks for them is run, unless many do', () => {
  const file = code('renderer/src/sidebar.tsx')
  assert.ok(!names([file]).includes('worktree'))
  assert.ok((checksFor(root, [file], [], ["t('Started by {name}', { name })"]) as Map<string, string>).has('worktree'))
  // Words that many of them say tell nothing about which.
  assert.deepEqual([...(checksFor(root, [file], [], ["t('New session')"]) as Map<string, string>).keys()], names([file]))
})

test('those changed with the same files before come first, whatever else changes often', () => {
  const [a, b] = [code('main/a.ts'), code('main/b.ts')]
  const merges = [[a, check('terminal')], [a, check('terminal'), check('chat')], [b, check('chat')], [b, check('chat')], [b, check('chat')]]
  assert.deepEqual(changedTogether([a], merges), ['terminal', 'chat'])
  // A merge of very many files says nothing about which belong together.
  assert.deepEqual(changedTogether([a], [[a, check('files'), ...Array.from({ length: 40 }, (_, i) => code(`main/${i}.ts`))]]), [])
})

test('a check that puts its own value in place of the browser’s is run when a changed line reads it', () => {
  assert.deepEqual(
    [...(replacedIn("Object.defineProperty(el, 'clientWidth', { get: () => 1 })\nObject.defineProperty(document, 'hidden', { value: true })") as Set<string>)].sort(),
    ['.clientWidth', 'document.hidden'],
  )
  const file = code('renderer/src/messageRail.tsx')
  const why = checksFor(root, [file], [], [], ['    const observer = new ResizeObserver(() => setHeight(list.clientWidth >= RAIL_MIN_WIDTH ? list.clientHeight : null))']) as Map<string, string>
  assert.equal(why.get('chat-unsettled'), 'puts its own clientWidth in place')
  // Another element's `hidden` is not the page's.
  assert.ok(!(checksFor(root, [file], [], [], ['    box.hidden = true']) as Map<string, string>).has('changes-follow'))
  // Nor is it read in a comment.
  assert.ok(!(checksFor(root, [file], [], [], ['  // list.clientWidth is read here']) as Map<string, string>).has('chat-unsettled'))
})
