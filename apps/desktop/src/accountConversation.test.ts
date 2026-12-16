import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { conversationFile, newReading, readNew } from './main/chatRead.ts'
import { setAccountHomes } from './main/vendorHome.ts'

const ID = '11111111-2222-4333-8444-555555555555'

test("a conversation in two accounts' folders is read from its own session's account", () => {
  const root = mkdtempSync(join(tmpdir(), 'oyakata-account-'))
  const was = { claude: process.env.CLAUDE_CONFIG_DIR, codex: process.env.CODEX_HOME }
  // The second account's folder is a copy of the usual one, and the conversation went on there.
  const put = (home: string, ...path: string[]) => {
    mkdirSync(join(root, home, ...path.slice(0, -1)), { recursive: true })
    const file = join(root, home, ...path)
    writeFileSync(file, JSON.stringify({ type: 'user', uuid: home, message: { role: 'user', content: home } }) + '\n')
    return file
  }
  try {
    process.env.CLAUDE_CONFIG_DIR = join(root, 'usual')
    process.env.CODEX_HOME = join(root, 'usual')
    const [usual, second] = ['usual', 'second'].map((home) => ({
      claude: put(home, 'projects', '-p', `${ID}.jsonl`),
      codex: put(home, 'sessions', '2026', '01', '02', `rollout-2026-01-02T03-04-05-${ID}.jsonl`),
    })) as [{ claude: string; codex: string }, { claude: string; codex: string }]
    const folder = join(root, 'second')
    const homes = { claude: [folder], codex: [folder] }
    setAccountHomes({ ...homes, conversations: {} })
    assert.equal(conversationFile('claude', ID), usual.claude)
    assert.equal(conversationFile('codex', ID), usual.codex)
    setAccountHomes({ ...homes, conversations: { [ID]: folder } })
    assert.equal(conversationFile('claude', ID), second.claude)
    assert.equal(conversationFile('codex', ID), second.codex)
    // The chat too, which looks in the session's folder first.
    const reading = newReading('claude', ID, 0, '/p')
    readNew(reading)
    assert.equal(reading.path, second.claude)
  } finally {
    setAccountHomes({ claude: [], codex: [], conversations: {} })
    for (const [name, value] of [['CLAUDE_CONFIG_DIR', was.claude], ['CODEX_HOME', was.codex]] as const) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    rmSync(root, { recursive: true, force: true })
  }
})
