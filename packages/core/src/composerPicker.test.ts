import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyPick, builtInCommands, pickerTrigger, rankCommands, rankFiles, readFrontMatter } from './index.ts'

test('a slash at the start, or after a space, opens the command picker; an @ opens the file picker', () => {
  assert.deepEqual(pickerTrigger('/'), { kind: 'command', query: '', start: 0 })
  assert.deepEqual(pickerTrigger('/comp'), { kind: 'command', query: 'comp', start: 0 })
  assert.deepEqual(pickerTrigger('use /voice'), { kind: 'command', query: 'voice', start: 4 })
  assert.deepEqual(pickerTrigger('look at @src/ma'), { kind: 'file', query: 'src/ma', start: 8 })
  assert.deepEqual(pickerTrigger('@'), { kind: 'file', query: '', start: 0 })
  // A path or an address is prose, not a trigger.
  assert.equal(pickerTrigger('see src/main.ts'), null)
  assert.equal(pickerTrigger('mail me@example.com'), null)
  assert.equal(pickerTrigger('/compact now'), null)
})

test('a pick replaces the trigger and the rest of the typed word with the token and one space', () => {
  const t = pickerTrigger('/comp')!
  assert.deepEqual(applyPick('/compxx later', 5, t, '/compact'), { text: '/compact later', caret: 9 })
  const f = pickerTrigger('look at @ma')!
  assert.deepEqual(applyPick('look at @ma', 11, f, '@src/main.ts'), { text: 'look at @src/main.ts ', caret: 21 })
})

test('commands rank by how the name matches; files by the file name, then the path', () => {
  const items = [
    { name: 'compact', kind: 'command' as const },
    { name: 'clear', kind: 'command' as const },
    { name: 'voice-audio', description: 'Read lines aloud', kind: 'skill' as const },
  ]
  assert.deepEqual(rankCommands(items, 'c').map((i) => i.name), ['clear', 'compact', 'voice-audio'])
  assert.deepEqual(rankCommands(items, 'aloud').map((i) => i.name), ['voice-audio'])
  assert.deepEqual(rankCommands(items, 'zzz'), [])
  const files = ['docs/main-notes.md', 'src/main.ts', 'src/app/main.tsx', 'README.md']
  assert.deepEqual(rankFiles(files, 'main'), ['src/main.ts', 'src/app/main.tsx', 'docs/main-notes.md'])
  assert.deepEqual(rankFiles(files, 'docs/'), ['docs/main-notes.md'])
  assert.deepEqual(rankFiles(files, 'src\\app'), ['src/app/main.tsx'])
})

test('front matter gives a skill its name and description; each agent has its own built-in commands', () => {
  assert.deepEqual(readFrontMatter('---\nname: voice-audio\ndescription: "Read lines aloud"\n---\n# Voice'), { name: 'voice-audio', description: 'Read lines aloud' })
  assert.equal(readFrontMatter('# No front matter'), null)
  assert.ok(builtInCommands('claude').some((c) => c.name === 'compact'))
  assert.ok(builtInCommands('codex').some((c) => c.name === 'new'))
  assert.deepEqual(builtInCommands('shell'), [])
})
