import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { latestTurnsOf, SESSION_READ_TURN_CHARS, type Session } from '@oyakata/core'
import { sessionConversationFile } from './main/sessionConversationFile.ts'

const GROK_ID = '11111111-2222-4333-8444-555555555555'
const OLD_AGY = '22222222-2222-4333-8444-555555555555'
const NEW_AGY = '33333333-2222-4333-8444-555555555555'

function session(vendor: string, extra: Partial<Session> = {}): Session {
  return { id: 's_x', title: 'X', vendor, cwd: join(tmpdir(), 'oyakata-conv-app'), ...extra } as unknown as Session
}

function lines(...ls: object[]): string {
  return ls.map((l) => JSON.stringify(l)).join('\n') + '\n'
}

test("a Grok Build or Antigravity session's conversation is found and read like the others", () => {
  const root = mkdtempSync(join(tmpdir(), 'oyakata-conv-'))
  const was = { grok: process.env.GROK_HOME, agy: process.env.OYAKATA_ANTIGRAVITY_HOME }
  try {
    process.env.GROK_HOME = join(root, 'grok')
    process.env.OYAKATA_ANTIGRAVITY_HOME = join(root, 'agy')
    const app = session('grok').cwd

    const grokDir = join(root, 'grok', 'sessions', encodeURIComponent(app), GROK_ID)
    mkdirSync(grokDir, { recursive: true })
    writeFileSync(
      join(grokDir, 'chat_history.jsonl'),
      lines(
        { type: 'user', content: [{ type: 'text', text: '<user_query>\nCache the avatars\n</user_query>' }], prompt_index: 0 },
        { type: 'assistant', content: 'Cached: they load once now.' },
      ),
    )
    assert.equal(sessionConversationFile(session('grok'))?.file, undefined, 'no ID, no conversation')
    const grok = sessionConversationFile(session('grok', { vendorSessionId: GROK_ID }))
    assert.equal(grok?.vendor, 'grok')
    assert.deepEqual(latestTurnsOf('grok', readFileSync(grok!.file, 'utf8'), true, 2).map((t) => t.text), ['Cache the avatars', 'Cached: they load once now.'])
    assert.equal(sessionConversationFile(session('grok', { vendorSessionId: '99999999-2222-4333-8444-555555555555' })), null)

    const logs = (id: string) => join(root, 'agy', 'brain', id, '.system_generated', 'logs')
    for (const [id, said] of [[OLD_AGY, 'Old answer.'], [NEW_AGY, 'Translated it.']] as const) {
      mkdirSync(logs(id), { recursive: true })
      writeFileSync(
        join(logs(id), 'transcript.jsonl'),
        lines(
          { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>\nTranslate the help page\n</USER_REQUEST>' },
          { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', content: said },
        ),
      )
    }
    mkdirSync(join(root, 'agy', 'cache'), { recursive: true })
    const listed = (id: string, at: number) => ({ summary: { ID: id, Title: '', WorkspaceURIs: [`file:///${app.replace(/\\/g, '/').replace(/^\//, '')}`], AppDataDir: 'antigravity-cli', UpdatedAt: new Date(at).toISOString() } })
    writeFileSync(join(root, 'agy', 'cache', 'conversation_metadata.json'), JSON.stringify({ conversations: { [OLD_AGY]: listed(OLD_AGY, 1_000_000), [NEW_AGY]: listed(NEW_AGY, 2_000_000) } }))

    // No ID: the latest conversation listed for the session's folder.
    const agy = sessionConversationFile(session('antigravity'))
    assert.equal(agy?.vendor, 'antigravity')
    assert.match(agy!.file, new RegExp(NEW_AGY))
    // Another folder has none.
    assert.equal(sessionConversationFile(session('antigravity', { cwd: join(tmpdir(), 'elsewhere') })), null)
    // An ID the app knows wins over the folder's latest.
    assert.match(sessionConversationFile(session('antigravity', { vendorSessionId: OLD_AGY }))!.file, new RegExp(OLD_AGY))
    // Kept whole beside the one with long replies cut short: that one is read, by either way.
    const long = 'word '.repeat(700).trim()
    writeFileSync(join(logs(NEW_AGY), 'transcript.jsonl'), lines({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', content: 'word word\n<truncated 3489 bytes>\nword' }))
    writeFileSync(join(logs(NEW_AGY), 'transcript_full.jsonl'), lines({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', content: long }))
    for (const known of [{}, { vendorSessionId: NEW_AGY }]) {
      const whole = sessionConversationFile(session('antigravity', known))!
      assert.deepEqual(latestTurnsOf('antigravity', readFileSync(whole.file, 'utf8'), true, 1, SESSION_READ_TURN_CHARS).map((t) => t.text), [long])
    }
  } finally {
    if (was.grok === undefined) delete process.env.GROK_HOME
    else process.env.GROK_HOME = was.grok
    if (was.agy === undefined) delete process.env.OYAKATA_ANTIGRAVITY_HOME
    else process.env.OYAKATA_ANTIGRAVITY_HOME = was.agy
    rmSync(root, { recursive: true, force: true })
  }
})
