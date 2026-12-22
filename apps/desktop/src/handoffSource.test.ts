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
