import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { sessionMailBundleText, sessionMailText } from '@oyakata/core'
import { conversationMarkdown, type ExportPart } from './main/chatExport.ts'
import { readExportPart, type ChatVendor } from './main/chatRead.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-markdown-'))
after(() => rmSync(dir, { recursive: true, force: true }))
process.env.CLAUDE_CONFIG_DIR = process.env.CODEX_HOME = dir
const claude = join(dir, 'projects', 'work')
const codex = join(dir, 'sessions', '2026', '11', '01')
for (const path of [claude, codex]) mkdirSync(path, { recursive: true })

function record(vendor: ChatVendor, lines: unknown[], tail = '') {
  const id = randomUUID()
  const file = vendor === 'claude' ? join(claude, id + '.jsonl') : join(codex, 'rollout-2026-11-01T00-00-00-' + id + '.jsonl')
  writeFileSync(file, lines.map((line) => JSON.stringify(line) + '\n').join('') + tail)
  return (from: number, pending?: ExportPart['pending']) => readExportPart(vendor, id, from, pending)
}

test('Claude export reaches the first and last messages with no hidden text or tool output', async () => {
  const read = record('claude', [
    { type: 'user', uuid: 'q', message: { content: 'Plan the release' } },
    { type: 'user', uuid: 'meta', isMeta: true, message: { content: 'internal' } },
    { type: 'user', uuid: 'rule', message: { content: '<system-reminder>internal</system-reminder>' } },
    { type: 'assistant', uuid: 'a', message: { content: [
      { type: 'thinking', thinking: 'internal' },
      { type: 'tool_use', id: 't', name: 'Bash', input: { description: 'internal', command: 'git status' } },
    ] } },
    { type: 'user', uuid: 'result', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: 'long'.repeat(2_200_000) }] } },
    { type: 'assistant', uuid: 'last', message: { content: [{ type: 'text', text: '**Ready**' }] } },
  ])
  let pages = 0
  const text = await conversationMarkdown(async (at) => { pages++; return read(at) })
  assert.equal(pages, 2)
  assert.equal(text, '## You\n\nPlan the release\n\n### Bash\n\n```\ngit status\n```\n\n## Claude Code\n\n**Ready**\n')
})

test('Codex export includes only messages and tool commands, with a fence longer than the command contains', async () => {
  const item = (payload: unknown) => ({ type: 'response_item', payload })
  const read = record('codex', [
    item({ type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'internal' }] }),
    item({ type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions for work' }, { type: 'input_text', text: 'Check this' }] }),
    item({ type: 'function_call', name: 'exec_command', call_id: 't', arguments: JSON.stringify({ cmd: "echo '```'" }) }),
    item({ type: 'function_call_output', call_id: 't', output: 'internal' }),
    item({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Done.' }] }),
  ])
  assert.equal(await conversationMarkdown(async (from) => read(from)), "## You\n\nCheck this\n\n### Shell\n\n````\necho '```'\n````\n\n## Codex\n\nDone.\n")
})

test('messages from other sessions keep their senders without the instructions for replying', async () => {
  const first = sessionMailText({ title: 'Planning', vendor: 'codex' }, 'What changed?')
  const second = sessionMailText({ title: 'Review', vendor: 'shell' }, 'Is this ready?')
  const bundle = sessionMailBundleText([first, second])
  const read = record('codex', [bundle, '[Oyakata: a scheduled task]\n\nCheck the release.'].map((text) => ({
    type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
  })))
  assert.equal(await conversationMarkdown(async (at) => read(at)),
    '## Session — Planning\n\nWhat changed?\n\n## Session — Review\n\nIs this ready?\n\n## Oyakata\n\n[Oyakata: a scheduled task]\n\nCheck the release.\n')
})

test('Claude notices keep the visible source of a turn but never its hidden prompt', async () => {
  const read = record('claude', [
    { type: 'user', uuid: 'one', message: { content: sessionMailText({ title: 'Planning', vendor: 'claude' }, 'Ready?') } },
    { type: 'user', uuid: 'two', isMeta: true, origin: { kind: 'peer', name: 'Review' }, message: { content: 'internal' } },
    { type: 'user', uuid: 'three', origin: { kind: 'task', subkind: 'scheduled-trigger' }, message: { content: 'internal' } },
    { type: 'user', uuid: 'four', origin: { kind: 'task' }, message: { content: 'internal' } },
  ])
  assert.equal(await conversationMarkdown(async (at) => read(at)),
    '## Session — Planning\n\nReady?\n\n## Oyakata\n\nA message from Review\n\n## Oyakata\n\nA scheduled task ran\n\n## Oyakata\n\nA background task reported back\n')
})

test('a local Claude command and the answer to a question are included without the output', async () => {
  const read = record('claude', [
    { type: 'system', uuid: 'cmd', subtype: 'local_command', content: '<command-name>/recap</command-name>' },
    { type: 'system', uuid: 'out', subtype: 'local_command', commandRun: { command: 'recap' }, content: '<local-command-stdout>internal</local-command-stdout>' },
    { type: 'assistant', uuid: 'call', message: { content: [{ type: 'tool_use', id: 'q', name: 'AskUserQuestion', input: { questions: [{ question: 'Which file?' }] } }] } },
    { type: 'user', uuid: 'result', message: { content: [{ type: 'tool_result', tool_use_id: 'q', content: 'User has answered: "Which file?"="README.md". Internal details.' }] } },
  ])
  assert.equal(await conversationMarkdown(async (at) => read(at)), '## You\n\n/recap\n\n### AskUserQuestion\n\n**Question** Which file?\n\n**You** README.md\n')
})

test('a Codex answer on the next page stays with its question and leaves other output out', async () => {
  const read = record('codex', [
    { type: 'response_item', payload: { type: 'function_call', name: 'request_user_input', call_id: 'q', arguments: JSON.stringify({ questions: [{ id: 'file', question: 'Which file?' }] }) } },
    { type: 'response_item', payload: { type: 'function_call_output', call_id: 'other', output: 'long'.repeat(2_200_000) } },
    { type: 'response_item', payload: { type: 'function_call_output', call_id: 'q', output: JSON.stringify({ answers: { file: { answers: ['README.md'] } }, extra: 'internal' }) } },
  ])
  const text = await conversationMarkdown(async (at, pending) => read(at, pending))
  assert.match(text!, /^### [^\n]+\n\n\*\*Question\*\* Which file\?\n\n\*\*You\*\* README\.md\n$/)
})

test('a broken record or missing parent cannot be exported as a complete conversation', async () => {
  const broken = record('claude', [{ type: 'user', message: { content: 'First' } }], '{"type":')
  assert.throws(() => broken(0))
  const copy = record('codex', [
    { type: 'session_meta', payload: { history_base: { thread_id: randomUUID(), end_byte_offset: 500 } } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Last' }] } },
  ])
  assert.equal(copy(0), null)
})

test('a lost, repeated, discontinuous or resized page never yields a partial document', async () => {
  const page: ExportPart = { from: 0, to: 20, size: 40, blocks: [{ key: 'a', text: 'First' }] }
  for (const next of [null, page, { ...page, from: 21, to: 40 }, { ...page, from: 20, to: 41, size: 41 }, { ...page, from: 20 }]) {
    assert.equal(await conversationMarkdown(async (at) => at ? next : page), null)
  }
})
