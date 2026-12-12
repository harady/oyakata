import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeAiTitle } from './main/claudeAiTitle.ts'

const ID = '0f1e2d3c-4b5a-4968-8776-5a4b3c2d1e0f'
const lines = (...o: object[]) => o.map((x) => JSON.stringify(x)).join('\n') + '\n'

function withHome(file: string | null, body: () => Promise<void>): Promise<void> {
  const home = mkdtempSync(join(tmpdir(), 'oyakata-claude-title-'))
  const was = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = home
  if (file !== null) {
    mkdirSync(join(home, 'projects', 'work-app'), { recursive: true })
    writeFileSync(join(home, 'projects', 'work-app', `${ID}.jsonl`), file)
  }
  return body().finally(() => {
    if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = was
    rmSync(home, { recursive: true, force: true })
  })
}

test('the title Claude Code wrote into the conversation is read', () =>
  withHome(lines({ type: 'user', sessionId: ID }, { type: 'ai-title', aiTitle: 'README cleanup', sessionId: ID }), async () => {
    assert.equal(await claudeAiTitle(ID), 'README cleanup')
  }))

test('a name given with /rename wins over the title Claude Code made', () =>
  withHome(lines({ type: 'ai-title', aiTitle: 'README cleanup', sessionId: ID }, { type: 'custom-title', customTitle: 'Readme tidy', sessionId: ID }), async () => {
    assert.equal(await claudeAiTitle(ID), 'Readme tidy')
  }))

test('no title yet, no file, or not an ID: null', async () => {
  await withHome(lines({ type: 'user', sessionId: ID }), async () => assert.equal(await claudeAiTitle(ID), null))
  await withHome(null, async () => assert.equal(await claudeAiTitle(ID), null))
  assert.equal(await claudeAiTitle('../x'), null)
  assert.equal(await claudeAiTitle(7), null)
})
