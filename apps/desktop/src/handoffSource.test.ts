import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { handoffPrompt, type Session } from '@oyakata/core'
import { handoffSource } from './main/handoffSource.ts'

const GROK_ID = '11111111-2222-4333-8444-555555555555'

const session = (vendor: string, extra: Partial<Session> = {}): Session =>
  ({ id: 's_handoff', title: 'X', vendor, cwd: join(tmpdir(), 'oyakata-handoff-app'), ...extra }) as unknown as Session

test("a Grok Build conversation is handed on from its own file: what was said, in order, and where the file is", async () => {
  const root = mkdtempSync(join(tmpdir(), 'oyakata-handoff-'))
  const was = process.env.GROK_HOME
  try {
    process.env.GROK_HOME = join(root, 'grok')
    const dir = join(root, 'grok', 'sessions', 'app', GROK_ID)
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'chat_history.jsonl')
    writeFileSync(file, [
      { type: 'system', content: 'You are Grok.' },
      { type: 'user', content: [{ type: 'text', text: '<user_query>\nCache the avatars\n</user_query>' }], prompt_index: 0 },
      { type: 'assistant', content: 'Cached: they load once now.' },
      { type: 'user', content: [{ type: 'text', text: '<user_query>\nNow the thumbnails\n</user_query>' }], prompt_index: 1 },
    ].map((l) => JSON.stringify(l)).join('\n') + '\n')
    const source = await handoffSource(session('grok', { vendorSessionId: GROK_ID }), null)
    assert.equal(source.path, file)
    assert.deepEqual(source.items.map((i) => [i.kind, 'text' in i ? i.text : '']), [['user', 'Cache the avatars'], ['text', 'Cached: they load once now.'], ['user', 'Now the thumbnails']])
    const brief = handoffPrompt({ from: 'Grok Build', items: source.items, transcriptPath: source.path, cwd: '/w' })
    assert.match(brief, /User: Cache the avatars\nGrok Build: Cached: they load once now.\nUser: Now the thumbnails/)
    // Not found: nothing to hand on, and no file named.
    assert.deepEqual(await handoffSource(session('grok', { vendorSessionId: '99999999-2222-4333-8444-555555555555' }), null), { items: [], path: null })
    assert.deepEqual(await handoffSource(session('opencode', { vendorSessionId: 'x' }), null), { items: [], path: null })
    // A chat run over ACP: the conversation it built, with the file when there is one.
    const live = [{ kind: 'user' as const, id: 'u', text: 'Go on', images: [] }]
    assert.deepEqual(await handoffSource(session('grok', { vendorSessionId: GROK_ID }), live), { items: live, path: file })
    assert.deepEqual(await handoffSource(session('opencode', { vendorSessionId: 'x' }), live), { items: live, path: null })
  } finally {
    if (was === undefined) delete process.env.GROK_HOME
    else process.env.GROK_HOME = was
    rmSync(root, { recursive: true, force: true })
  }
})

test('an Antigravity conversation is handed on only when it is known by its ID, never as its folder\'s latest', async () => {
  const root = mkdtempSync(join(tmpdir(), 'oyakata-handoff-agy-'))
  const was = process.env.OYAKATA_ANTIGRAVITY_HOME
  const OLD = '22222222-2222-4333-8444-555555555555'
  const NEW = '33333333-2222-4333-8444-555555555555'
  try {
    process.env.OYAKATA_ANTIGRAVITY_HOME = join(root, 'agy')
    const app = session('antigravity').cwd
    const logs = (id: string) => join(root, 'agy', 'brain', id, '.system_generated', 'logs')
    // Two conversations in one folder; the newer is listed as its latest.
    for (const [id, said] of [[OLD, 'Old answer.'], [NEW, 'New answer.']] as const) {
      mkdirSync(logs(id), { recursive: true })
      writeFileSync(join(logs(id), 'transcript.jsonl'), [
        { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>\nTranslate the help page\n</USER_REQUEST>' },
        { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', content: said },
      ].map((l) => JSON.stringify(l)).join('\n') + '\n')
    }
    mkdirSync(join(root, 'agy', 'cache'), { recursive: true })
    const listed = (id: string, at: number) => ({ summary: { ID: id, Title: '', WorkspaceURIs: [`file:///${app.replace(/\\/g, '/').replace(/^\//, '')}`], AppDataDir: 'antigravity-cli', UpdatedAt: new Date(at).toISOString() } })
    writeFileSync(join(root, 'agy', 'cache', 'conversation_metadata.json'), JSON.stringify({ conversations: { [OLD]: listed(OLD, 1_000_000), [NEW]: listed(NEW, 2_000_000) } }))

    // No ID: neither the newer conversation's words nor its file.
    assert.deepEqual(await handoffSource(session('antigravity'), null), { items: [], path: null })
    const live = [{ kind: 'user' as const, id: 'u', text: 'Only this chat', images: [] }]
    assert.deepEqual(await handoffSource(session('antigravity'), live), { items: live, path: null }, 'its own chat, with no file of another')
    // With its ID: its own words and file, the older one here.
    const own = await handoffSource(session('antigravity', { vendorSessionId: OLD }), null)
    assert.equal(own.path, join(logs(OLD), 'transcript.jsonl'))
    assert.deepEqual(own.items.map((i) => ('text' in i ? i.text : '')), ['Translate the help page', 'Old answer.'])
    assert.equal((await handoffSource(session('antigravity', { vendorSessionId: OLD }), live)).path, join(logs(OLD), 'transcript.jsonl'))
  } finally {
    if (was === undefined) delete process.env.OYAKATA_ANTIGRAVITY_HOME
    else process.env.OYAKATA_ANTIGRAVITY_HOME = was
    rmSync(root, { recursive: true, force: true })
  }
})
