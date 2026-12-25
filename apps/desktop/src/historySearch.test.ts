import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { cancelBodySearch, searchBodies, searchFiles, searchConversationFile, snippetOf } from './main/historySearch.ts'

const line = (role: string, text: string) => JSON.stringify({ type: role, message: { role, content: text } })

function withFiles(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-hist-search-'))
  return body(dir).finally(() => rmSync(dir, { recursive: true, force: true }))
}

test('a word in the text of a conversation is found, with the words around it', () =>
  withFiles(async (dir) => {
    const file = join(dir, 'a.jsonl')
    writeFileSync(file, [line('user', 'hello'), line('assistant', 'The Release Notes page is in docs/changes.md, as you asked.')].join('\n') + '\n')
    const snippet = await searchConversationFile(file, 'release notes', () => false)
    assert.ok(snippet?.includes('Release Notes page'))
    assert.equal(await searchConversationFile(file, 'nothing like it', () => false), null)
  }))

test('a word that is only a field name is not a match', () =>
  withFiles(async (dir) => {
    const file = join(dir, 'a.jsonl')
    writeFileSync(file, line('user', 'hello') + '\n')
    assert.equal(await searchConversationFile(file, 'content', () => false), null)
  }))

test('only what was said or done is a match, not what the agent keeps beside it', () =>
  withFiles(async (dir) => {
    const claude = join(dir, 'claude.jsonl')
    const beside = { sessionId: 's1', uuid: 'u1', cwd: 'C:\\work\\frontend', gitBranch: 'feature/login', version: '2.1.0' }
    writeFileSync(claude, [
      { ...beside, type: 'attachment', attachment: { type: 'skill_listing', content: 'calendar: plans a week' } },
      { ...beside, type: 'attachment', attachment: { type: 'queued_command', prompt: 'and the footer' } },
      { ...beside, type: 'user', message: { role: 'user', content: 'Please fix the header' } },
      { ...beside, type: 'assistant', message: { role: 'assistant', model: 'some-model', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm lint', id: 'DOC-7' } }] } },
      { ...beside, type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'no problems found' }] } },
    ].map((l) => JSON.stringify(l)).join('\n'))
    const codex = join(dir, 'codex.jsonl')
    writeFileSync(codex, [
      { type: 'session_meta', payload: { id: 'c1', cwd: '/work/frontend', base_instructions: { text: 'You can use a calendar.' } } },
      { type: 'turn_context', payload: { cwd: '/work/frontend', model: 'some-model' } },
      { type: 'world_state', payload: { state: { tools: { calendar: 'plans a week' } } } },
      { type: 'response_item', payload: { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'The calendar is off.' }] } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>\n<cwd>/work/frontend</cwd>\n</environment_context>' }, { type: 'input_text', text: 'Please fix the header' }] } },
      { type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: '{"command":"pnpm lint"}', call_id: 'c' } },
      { type: 'response_item', payload: { type: 'function_call_output', call_id: 'c', output: 'no problems found' } },
    ].map((l) => JSON.stringify(l)).join('\n'))
    for (const file of [claude, codex]) {
      for (const word of ['the header', 'pnpm lint', 'problems found']) assert.ok(await searchConversationFile(file, word, () => false), `${file}: ${word}`)
      for (const word of ['frontend', 'login', 'calendar', 'some-model', 'user', '2.1.0', 'tool_', 'function_call']) assert.equal(await searchConversationFile(file, word, () => false), null, `${file}: ${word}`)
    }
    for (const word of ['the footer', 'DOC-7']) assert.ok(await searchConversationFile(claude, word, () => false), word)
  }))

test('Japanese text and a quoted word are found', () =>
  withFiles(async (dir) => {
    const file = join(dir, 'a.jsonl')
    writeFileSync(file, line('user', '履歴の検索を直したい。"quoted word" もある') + '\n')
    assert.ok(await searchConversationFile(file, '検索', () => false))
    assert.ok(await searchConversationFile(file, '"quoted word"', () => false))
  }))

test('a line across two blocks is read whole', () =>
  withFiles(async (dir) => {
    const file = join(dir, 'a.jsonl')
    const filler = line('user', 'x'.repeat(900_000))
    const lines: string[] = []
    for (let i = 0; i < 6; i++) lines.push(filler)
    lines.push(line('assistant', 'the needle-word sits late in a big file'))
    writeFileSync(file, lines.join('\n') + '\n')
    assert.ok(await searchConversationFile(file, 'needle-word', () => false))
  }))

test('a word is found whatever the case of its letters, those outside English too', () =>
  withFiles(async (dir) => {
    const file = join(dir, 'a.jsonl')
    writeFileSync(file, [line('user', 'ÉTÉ à la plage'), line('user', 'Привет, мир'), line('user', 'ΟΔΟΣ 5'), line('user', 'ã81')].join('\n') + '\n')
    for (const word of ['été', 'Été À', 'ПРИВЕТ', 'привет, Мир', 'οδος', 'οδοσ']) assert.ok(await searchConversationFile(file, word, () => false), word)
    for (const word of ['ete', 'приветы', 'Ä81']) assert.equal(await searchConversationFile(file, word, () => false), null, word)
  }))

test('a line of a million Japanese letters is read, a longer one is passed over, and what follows is found', () =>
  withFiles(async (dir) => {
    const file = join(dir, 'a.jsonl')
    writeFileSync(file, [line('user', 'あ'.repeat(1_000_000) + '灯台'), line('user', 'い'.repeat(1_100_000) + '桟橋'), line('user', '灯油と港')].join('\n') + '\n')
    assert.ok(await searchConversationFile(file, '灯台', () => false))
    assert.equal(await searchConversationFile(file, '桟橋', () => false), null)
    assert.ok(await searchConversationFile(file, '港', () => false))
  }))

test('a search stops when told to, and a newer search stops the older', () =>
  withFiles(async (dir) => {
    const file = join(dir, 'a.jsonl')
    writeFileSync(file, line('user', 'found me') + '\n')
    assert.equal(await searchConversationFile(file, 'found me', () => true), null)
    const result = searchBodies([file, file], 'found me')
    cancelBodySearch()
    const done = await result
    assert.equal(done.complete, false)
  }))

test('files are searched in the order given and the matches keep it', () =>
  withFiles(async (dir) => {
    const a = join(dir, 'a.jsonl')
    const b = join(dir, 'b.jsonl')
    const c = join(dir, 'c.jsonl')
    writeFileSync(a, line('user', 'alpha word') + '\n')
    writeFileSync(b, line('user', 'beta') + '\n')
    writeFileSync(c, line('user', 'gamma word') + '\n')
    const { matches, complete } = await searchBodies([c, b, a], 'word')
    assert.deepEqual(matches.map((m) => m.file), [c, a])
    assert.equal(complete, true)
  }))

test('a snippet is short and marks what it cut', () => {
  const text = 'a'.repeat(100) + ' target ' + 'b'.repeat(100)
  const s = snippetOf(text, 'target')!
  assert.ok(s.startsWith('…') && s.endsWith('…') && s.includes('target') && s.length < 110)
})

test('a search that stops early says why: enough found, or the time limit', () =>
  withFiles(async (dir) => {
    const files = Array.from({ length: 45 }, (_, i) => {
      const f = join(dir, `${i}.jsonl`)
      writeFileSync(f, line('user', `word ${i}`) + '\n')
      return f
    })
    const many = await searchBodies(files, 'word')
    assert.deepEqual([many.matches.length, many.complete, many.stopped], [40, false, 'matches'])
    const late = await searchBodies(files, 'word', -1)
    assert.deepEqual([late.complete, late.stopped], [false, 'time'])
    const all = await searchBodies(files.slice(0, 3), 'word')
    assert.deepEqual([all.complete, all.stopped], [true, undefined])
  }))

test('a word is found after lines whose capital dotted I lengthens when lower-cased', () =>
  withFiles(async (dir) => {
    const file = join(dir, 'a.jsonl')
    // "İ" is one character, but two once lower-cased: positions in the lower-cased text must not be used on the original.
    writeFileSync(file, [line('user', 'İ'.repeat(200)), line('assistant', 'the needle is here')].join('\n') + '\n')
    assert.ok((await searchConversationFile(file, 'needle', () => false))?.includes('needle'))
  }))

test('a snippet is cut around the word even after capital dotted I letters', () => {
  const text = 'İ'.repeat(200) + ' then the needle sits here, with words after it'
  const snippet = snippetOf(text, 'needle')
  assert.ok(snippet?.includes('needle'), String(snippet))
})

test('a search a command asks for and one of the History tab do not stop each other', () =>
  withFiles(async (dir) => {
    const files = Array.from({ length: 5 }, (_, i) => {
      const f = join(dir, `${i}.jsonl`)
      writeFileSync(f, line('user', `word ${i}`) + '\n')
      return f
    })
    const [tab, asked] = await Promise.all([searchBodies(files, 'word'), searchFiles(files, 'word', 3)])
    assert.deepEqual([tab.matches.length, tab.complete], [5, true])
    assert.deepEqual([asked.matches.length, asked.stopped], [3, 'matches'])
  }))
