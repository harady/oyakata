import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyPick, builtInCommands, CODEX_INIT_REQUEST, codexGoalCommand, isCodexCompactCommand, isCodexInitCommand, isCodexNewCommand, isCodexPlanCommand, enterPicksCommand, groupCommands, knownCommandIn, messageOpensOwnScreen, opensOwnScreen, pickerTrigger, rankCommands, rankReferences, referenceToken, type GithubReference, rankFiles, readFrontMatter, sessionMentions, withFolderMentions } from './index.ts'

test('a command that opens the agent’s own screen is known, offered in the picker or not', () => {
  assert.equal(opensOwnScreen('claude', 'model'), true)
  assert.equal(opensOwnScreen('claude', 'login'), true)
  assert.equal(opensOwnScreen('claude', 'buddy'), true)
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
  // In Codex a `$` names a skill, at the start or after a space; elsewhere it is only a dollar.
  assert.deepEqual(pickerTrigger('$', true), { kind: 'skill', query: '', start: 0 })
  assert.deepEqual(pickerTrigger('then $add-m', true), { kind: 'skill', query: 'add-m', start: 5 })
  for (const text of ['US$5', 'then $add-model it', '$HOME/bin', '$$']) assert.equal(pickerTrigger(text, true), null, text)
  assert.equal(pickerTrigger('$add'), null)
  assert.deepEqual(applyPick('use /add', 8, pickerTrigger('use /add')!, '$add-model'), { text: 'use $add-model ', caret: 15 })
})

test('a pick replaces the trigger and the rest of the typed word with the token and one space', () => {
  const t = pickerTrigger('/comp')!
  assert.deepEqual(applyPick('/compxx later', 5, t, '/compact'), { text: '/compact later', caret: 9 })
  const f = pickerTrigger('look at @ma')!
  assert.deepEqual(applyPick('look at @ma', 11, f, '@src/main.ts'), { text: 'look at @src/main.ts ', caret: 21 })
})

test('@ opens the files right after Chinese, Japanese or Korean text, which has no spaces', () => {
  for (const before of ['これを', 'ファイル', 'サーバー', '請看', '파일을', '直した。', '「', '（', '、', '確認：']) {
    assert.deepEqual(pickerTrigger(before + '@src'), { kind: 'file', query: 'src', start: before.length }, before)
  }
  // The last one asked for, and a name of its own script or with an @ further in.
  assert.deepEqual(pickerTrigger('@a.ts、@b'), { kind: 'file', query: 'b', start: 6 })
  assert.deepEqual(pickerTrigger('これを@設計'), { kind: 'file', query: '設計', start: 3 })
  assert.deepEqual(pickerTrigger('これを@node_modules/@types'), { kind: 'file', query: 'node_modules/@types', start: 3 })
  assert.deepEqual(pickerTrigger('これを @node_modules/@types'), { kind: 'file', query: 'node_modules/@types', start: 4 })
  // A mail address is not one, nor are the wide forms of letters and digits.
  for (const text of ['me@example', '連絡先はme@example.com', '連絡先はme1@example', '宛先：a.b-c_d@example', 'ｍｅ@example', '１@example']) assert.equal(pickerTrigger(text), null, text)
})

test('a file picked inside such text is set apart by spaces, and leaves what follows it', () => {
  const pick = (before: string, after: string) => applyPick(before + after, before.length, pickerTrigger(before)!, '@src/main.ts', ['src/main.ts', 'docs/設計メモ.md', 'docs/'])
  assert.deepEqual(pick('これを@ma', ''), { text: 'これを @src/main.ts ', caret: 17 })
  assert.deepEqual(pick('これを@ma', 'を直して'), { text: 'これを @src/main.ts を直して', caret: 17 })
  assert.deepEqual(pick('これを@ma', 'in.tsを直して'), { text: 'これを @src/main.ts を直して', caret: 17 })
  assert.deepEqual(pick('これを @ma', '、次に'), { text: 'これを @src/main.ts 、次に', caret: 17 })
  // Letters and digits that are no part of a file's name are the sentence's too.
  assert.deepEqual(pick('これを@ma', '2027直して'), { text: 'これを @src/main.ts 2027直して', caret: 17 })
  assert.deepEqual(pick('look at @ma', 'the rest'), { text: 'look at @src/main.ts the rest', caret: 21 })
})

test('a mention picked again from inside its name goes whole, whatever its script', () => {
  const pick = (before: string, after: string) => applyPick(before + after, before.length, pickerTrigger(before)!, '@src/main.ts', ['src/main.ts', 'docs/設計メモ.md', 'docs/設計.md', 'docs/']).text
  assert.equal(pick('これを @docs/設', '計メモ.md を直して'), 'これを @src/main.ts を直して')
  assert.equal(pick('これを@設計', 'メモ.mdを直して'), 'これを @src/main.ts を直して')
  assert.equal(pick('see @Src/m', 'ain.ts, then'), 'see @src/main.ts , then')
  // With nothing typed yet, a name after the @ is the sentence's.
  assert.equal(pick('see @', 'src/main.ts'), 'see @src/main.ts src/main.ts')
  // A capital that is two characters as a small letter (U+0130) takes nothing more with it.
  const dotted = 'see @\u0130'
  assert.equal(applyPick(dotted + 'X.mdz', dotted.length, pickerTrigger(dotted)!, '@\u0130x.md', ['\u0130x.md']).text, 'see @\u0130x.md z')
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

// The order the picker always had: every path scored, then fully sorted.
function rankFilesBySortingAll(paths: readonly string[], query: string, limit = 50): string[] {
  const q = query.toLowerCase().replace(/\\/g, '/')
  const score = (path: string) => {
    if (!q) return 0
    const p = path.toLowerCase()
    const name = p.endsWith('/') ? p.slice(0, -1) : p
    const base = name.slice(name.lastIndexOf('/') + 1)
    if (base.startsWith(q)) return 0
    if (base.includes(q)) return 1
    return p.includes(q) ? 2 : -1
  }
  return paths
    .map((path) => ({ path, s: score(path) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s || a.path.length - b.path.length || a.path.localeCompare(b.path))
    .slice(0, limit)
    .map((x) => x.path)
}

function makePaths(count: number): string[] {
  let seed = 12345
  const next = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed % n
  }
  const parts = ['src', 'App', 'lib', 'docs', 'Main', 'a', 'ab', 'util', 'test', 'x.y']
  const out: string[] = []
  for (let i = 0; i < count; i++) {
    const depth = 1 + next(4)
    const segs: string[] = []
    for (let d = 0; d < depth; d++) segs.push(parts[next(parts.length)] + (next(3) === 0 ? String(next(50)) : ''))
    out.push(segs.join('/') + (next(5) === 0 ? '/' : next(2) === 0 ? '.ts' : '.md'))
  }
  return out
}

test('keeping only the best few gives the same files in the same order as sorting them all', () => {
  const paths = makePaths(3000)
  for (const query of ['', 'a', 'app', 'MAIN', 'src/', 'src\\a', 'x.y', 'ts', 'lib/ab', '/', 'zzz', 'a/', '.md']) {
    for (const limit of [1, 3, 50, 5000]) {
      assert.deepEqual(rankFiles(paths, query, limit), rankFilesBySortingAll(paths, query, limit), `${query} / ${limit}`)
    }
  }
  assert.deepEqual(rankFiles(paths, 'a', 0), [])
})

test('ranking 100,000 files compares far fewer paths than sorting them all', (t) => {
  // Counted, not timed: a busy computer can slow one of the two down for the whole of its turn.
  const paths = makePaths(100_000)
  const own = String.prototype.localeCompare
  let compared = 0
  t.after(() => (String.prototype.localeCompare = own))
  String.prototype.localeCompare = function (this: string, ...rest: Parameters<typeof own>) {
    compared++
    return own.apply(this, rest)
  } as typeof own
  const count = (rank: () => unknown) => {
    compared = 0
    rank()
    return compared
  }
  // Both match many files, which is where sorting them all hurts.
  for (const query of ['', 'a']) {
    const kept = count(() => rankFiles(paths, query))
    const sortedAll = count(() => rankFilesBySortingAll(paths, query))
    assert.ok(kept <= sortedAll / 10, `"${query}" compared ${kept} times; sorting all compared ${sortedAll}`)
  }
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

// Codex's app-server knows no commands: one offered in a chat and not done by the app goes to the model as words.
test('every command offered in a Codex chat with no terminal is done by the app', () => {
  const done = [isCodexNewCommand, isCodexInitCommand, isCodexCompactCommand, isCodexPlanCommand, codexGoalCommand]
  for (const { name, opensInTerminal } of builtInCommands('codex')) {
    if (!opensInTerminal) assert.equal(done.filter((is) => is(`/${name}`, 0)).length, 1, name)
  }
  for (const is of [isCodexNewCommand, isCodexInitCommand]) {
    assert.ok(!is('/new thing', 0) && !is('/init now', 0) && !is('new', 0) && !is('/new', 1) && !is('/init', 1))
  }
  assert.ok(!CODEX_INIT_REQUEST.startsWith('/'))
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

test('a message that starts with a command the app knows from an agent is named, and no other', () => {
  assert.equal(knownCommandIn('/rewind'), 'rewind')
  assert.equal(knownCommandIn('  /btw say hi  '), 'btw')
  assert.equal(knownCommandIn('/tasks\nwith more'), 'tasks')
  assert.equal(knownCommandIn('/login'), 'login')
  assert.equal(knownCommandIn('/etc is where it lives'), null)
  assert.equal(knownCommandIn('/etc/hosts has it'), null)
  assert.equal(knownCommandIn('/my-own-skill'), null)
  assert.equal(knownCommandIn('look at /rewind'), null)
  assert.equal(knownCommandIn('/rewind/now'), null)
  assert.equal(knownCommandIn(''), null)
})

test('session mentions leave out the session itself and those that cannot be read, and name by ID when the name is shared', () => {
  const at = (id: string, title: string, more: object = {}) => ({ id, title, vendor: 'claude', cwd: '/x', createdAt: 1, vendorSessionId: `v-${id}`, ...more }) as Parameters<typeof sessionMentions>[0][number]
  const sessions = [at('s_self', 'Docs'), at('s_a', 'Fix docs'), at('s_b', 'Docs review'), at('s_twin1', 'Twin'), at('s_twin2', 'Twin'),
    at('s_gone', 'Docs old', { archived: true }), at('s_new', 'Docs new', { vendorSessionId: undefined }), at('s_sh', 'Docs shell', { vendor: 'shell' })]
  assert.deepEqual(sessionMentions(sessions, 's_self', 'docs').map((m) => m.id), ['s_b', 's_a'])
  assert.equal(sessionMentions(sessions, 's_self', 'fix')[0]?.token, 'session "Fix docs" (oyakata session read "Fix docs")')
  assert.equal(sessionMentions(sessions, 's_self', 'twin')[1]?.token, 'session "Twin" (oyakata session read "s_twin2")')
})

test('# asks for a pull request or an issue, but never at a heading', () => {
  assert.deepEqual(pickerTrigger('see #12'), { kind: 'reference', query: '12', start: 4 })
  assert.deepEqual(pickerTrigger('see #'), { kind: 'reference', query: '', start: 4 })
  assert.deepEqual(pickerTrigger('#12'), { kind: 'reference', query: '12', start: 0 })
  assert.deepEqual(pickerTrigger('first\n#fix'), { kind: 'reference', query: 'fix', start: 6 })
  assert.deepEqual(pickerTrigger('#日本語'), { kind: 'reference', query: '日本語', start: 0 })
  assert.deepEqual(pickerTrigger('修正は#'), { kind: 'reference', query: '', start: 3 })
  const ref = pickerTrigger('修正は#12')!
  assert.deepEqual(ref, { kind: 'reference', query: '12', start: 3 })
  assert.equal(applyPick('修正は#12を参照', 6, ref, 'url (title)').text, '修正は url (title) を参照')
  // A line that begins with # and has nothing after it yet, a heading, a second #, a word's own #.
  assert.equal(pickerTrigger('#'), null)
  assert.equal(pickerTrigger('first\n#'), null)
  assert.equal(pickerTrigger('# Title'), null)
  assert.equal(pickerTrigger('## Title'), null)
  assert.equal(pickerTrigger('##'), null)
  assert.equal(pickerTrigger('C#'), null)
  assert.equal(pickerTrigger('a#12'), null)
  // The other triggers are as before.
  assert.deepEqual(pickerTrigger('/x'), { kind: 'command', query: 'x', start: 0 })
  assert.deepEqual(pickerTrigger('a @f'), { kind: 'file', query: 'f', start: 2 })
})

test('references: a number first, then the ones that begin with it, then words of the title', () => {
  const ref = (kind: 'pull' | 'issue', number: number, title: string, state: 'open' | 'closed' | 'merged' = 'open'): GithubReference =>
    ({ kind, number, title, state, url: `https://github.com/o/r/${kind === 'pull' ? 'pull' : 'issues'}/${number}` })
  const list = [ref('pull', 120, 'Fix the Login page'), ref('issue', 12, 'Login fails'), ref('pull', 7, 'Update docs', 'merged'), ref('issue', 1203, 'Docs typo')]
  assert.deepEqual(rankReferences(list, '12').map((r) => r.number), [12, 120, 1203])
  assert.deepEqual(rankReferences(list, 'login').map((r) => r.number), [120, 12])
  assert.deepEqual(rankReferences(list, 'DOCS').map((r) => r.number), [7, 1203])
  assert.deepEqual(rankReferences(list, '').map((r) => r.number), [120, 12, 7, 1203])
  assert.deepEqual(rankReferences(list, 'nothing'), [])
  assert.equal(rankReferences(Array.from({ length: 80 }, (_, i) => ref('issue', i + 1, 't')), '').length, 30)
})

test('a picked reference puts in its address and a short title on one line, never a body', () => {
  const r: GithubReference = { kind: 'pull', number: 5, title: 'Add  a\nthing', state: 'open', url: 'https://github.com/o/r/pull/5' }
  assert.equal(referenceToken(r), 'https://github.com/o/r/pull/5 (Add a thing)')
  assert.equal(referenceToken({ ...r, title: ' ' }), 'https://github.com/o/r/pull/5')
  assert.ok(referenceToken({ ...r, title: 'x'.repeat(500) }).length < 130)
})
