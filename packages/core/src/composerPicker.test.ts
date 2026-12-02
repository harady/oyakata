import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyPick, builtInCommands, enterPicksCommand, groupCommands, messageOpensOwnScreen, opensOwnScreen, pickerTrigger, rankCommands, rankFiles, readFrontMatter, withFolderMentions } from './index.ts'

test('a command that opens the agent’s own screen is known, offered in the picker or not', () => {
  assert.equal(opensOwnScreen('claude', 'model'), true)
  assert.equal(opensOwnScreen('claude', 'login'), true)
  assert.equal(opensOwnScreen('codex', 'login'), true)
  assert.equal(opensOwnScreen('claude', 'compact'), false)
  assert.equal(opensOwnScreen('shell', 'login'), false)
  // By what is sent: alone; a side question's answer shows on that screen, whatever is asked.
  assert.equal(messageOpensOwnScreen('claude', ' /model '), true)
  assert.equal(messageOpensOwnScreen('claude', '/model sonnet'), false)
  assert.equal(messageOpensOwnScreen('claude', '/btw which file was it?'), true)
  assert.equal(messageOpensOwnScreen('claude', '/btw\nwhich file\nwas it?'), true)
  assert.equal(messageOpensOwnScreen('claude', '/btw'), true)
  assert.equal(messageOpensOwnScreen('claude', 'see /btw'), false)
  assert.equal(messageOpensOwnScreen('codex', '/btw anything'), false)
})

test('the picker lists commands, then skills, and highlights the best match of all', () => {
  const items = [
    { name: 'voice-check', description: 'Check the voice', kind: 'skill' as const },
    { name: 'compact', description: 'Free up context', kind: 'command' as const },
    { name: 'review', description: 'Review the changes, checking the voice too', kind: 'command' as const },
  ]
  const names = (query: string) => {
    const grouped = groupCommands(items, query)
    return [grouped.items.map((c) => c.name).join(' '), grouped.items[grouped.preferred]?.name]
  }
  assert.deepEqual(names(''), ['compact review voice-check', 'compact'])
  // The skill's name matches; the command only mentions it.
  assert.deepEqual(names('voice'), ['review voice-check', 'voice-check'])
  assert.deepEqual(names('co'), ['compact', 'compact'])
  assert.deepEqual(names('nothing'), ['', undefined])
})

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

test('folder mentions include each ancestor once and match by its own name', () => {
  const paths = withFolderMentions(['README.md', 'src/app/main.ts', 'src/app/env.ts', 'docs/app-api.md'])
  assert.deepEqual(paths, ['README.md', 'src/app/main.ts', 'src/app/env.ts', 'docs/app-api.md', 'src/app/', 'src/', 'docs/'])
  assert.deepEqual(rankFiles(paths, 'app'), ['src/app/', 'docs/app-api.md', 'src/app/env.ts', 'src/app/main.ts'])
})

test('front matter gives a skill its name and description; each agent has its own built-in commands', () => {
  assert.deepEqual(readFrontMatter('---\nname: voice-audio\ndescription: "Read lines aloud"\n---\n# Voice'), { name: 'voice-audio', description: 'Read lines aloud' })
  assert.equal(readFrontMatter('# No front matter'), null)
  assert.ok(builtInCommands('claude').some((c) => c.name === 'compact'))
  assert.ok(builtInCommands('codex').some((c) => c.name === 'new'))
  assert.deepEqual(builtInCommands('shell'), [])
})

test('Claude Code’s commands include the everyday ones, and none that would confuse the app', () => {
  const names = builtInCommands('claude').map((c) => c.name)
  for (const name of ['rename', 'clear', 'compact', 'resume', 'model', 'effort', 'permissions', 'config', 'recap', 'btw', 'plan', 'code-review']) assert.ok(names.includes(name), name)
  for (const name of ['cd', 'exit', 'login', 'logout']) assert.ok(!names.includes(name), name)
  assert.equal(new Set(names).size, names.length)
})

test('the name typed comes first, and Enter picks only a command whose name starts with it', () => {
  const claude = builtInCommands('claude')
  // "/re": the commands starting with it, the very name first when typed in full.
  assert.deepEqual(rankCommands(claude, 're').slice(0, 5).map((c) => c.name), ['recap', 'release-notes', 'rename', 'resume', 'rewind'])
  assert.equal(rankCommands(claude, 'rename')[0]?.name, 'rename')
  assert.equal(rankCommands([{ name: 'plan-x', kind: 'skill' }, { name: 'plan', kind: 'command' }], 'plan')[0]?.name, 'plan')
  // "/review" finds code-review by the word inside it, but Enter does not turn one into the other.
  assert.equal(rankCommands(claude, 'review')[0]?.name, 'code-review')
  assert.equal(enterPicksCommand('code-review', 'review'), false)
  assert.equal(enterPicksCommand('recap', 're'), true)
  assert.equal(enterPicksCommand('Rename', 'ren'), true)
  // A name typed in full is sent as it is, as the agent runs it.
  assert.equal(enterPicksCommand('recap', 'recap'), false)
})
