import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { conversationGone } from './main/conversationGone.ts'
import { setAccountHomes } from './main/vendorHome.ts'

const ID = '5a1e0000-4444-4222-8333-444455556666'
const OTHER = '5a1e0000-4444-4222-8333-444455557777'

/** Made-up homes: the usual one, and a second account's. */
function homes(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'oyakata-gone-'))
  const was = { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, CODEX_HOME: process.env.CODEX_HOME }
  const usual = join(root, 'usual')
  const second = join(root, 'second')
  mkdirSync(usual)
  mkdirSync(second)
  process.env.CLAUDE_CONFIG_DIR = process.env.CODEX_HOME = usual
  setAccountHomes({ claude: [second], codex: [second], conversations: {} })
  t.after(() => {
    setAccountHomes({ claude: [], codex: [], conversations: {} })
    for (const [name, value] of Object.entries(was)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    rmSync(root, { recursive: true, force: true })
  })
  const put = (...path: string[]) => {
    mkdirSync(join(root, ...path.slice(0, -1)), { recursive: true })
    const file = join(root, ...path)
    writeFileSync(file, '')
    return file
  }
  return { root, usual, second, put }
}
const gone = async () => [await conversationGone('claude', ID, 'claude'), await conversationGone('codex', ID, 'codex')]

test('a conversation with no record in any of the folders is gone', async (t) => {
  const { put } = homes(t)
  assert.deepEqual(await gone(), [true, true])
  put('usual', 'projects', '-p', `${OTHER}.jsonl`)
  // What Claude Code keeps beside a conversation is not its record.
  put('usual', 'projects', '-p', ID, 'subagents', 'agent-1.jsonl')
  put('usual', 'sessions', '2026', '12', '01', `rollout-2026-12-01T10-00-00-${OTHER}.jsonl`)
  assert.deepEqual(await gone(), [true, true])
})

test('one whose record is there is not, whatever the agent made of it', async (t) => {
  const { put } = homes(t)
  // In the folder of another project, and in another form.
  const files = [put('usual', 'projects', '-elsewhere', `${ID}.jsonl`), put('usual', 'sessions', '2026', '12', '01', `rollout-2026-12-01T10-00-00-${ID}.jsonl.zst`)]
  assert.deepEqual(await gone(), [false, false])
  for (const file of files) rmSync(file)
  assert.deepEqual(await gone(), [true, true])
  // In another account's folder; for Codex, archived.
  put('second', 'projects', '-p', `${ID}.jsonl`)
  put('usual', 'archived_sessions', `rollout-2026-12-01T10-00-00-${ID}.jsonl`)
  assert.deepEqual(await gone(), [false, false])
})

test('nothing is said of a folder that cannot be read', async (t) => {
  const { root, second, put } = homes(t)
  // A file where the folder should be: listing it fails, as it does without the permission.
  const files = [put('second', 'projects'), put('second', 'sessions')]
  assert.deepEqual(await gone(), [false, false])
  for (const file of files) rmSync(file)
  // A link to a drive that is not connected.
  symlinkSync(join(root, 'not-connected'), join(second, 'projects'), 'junction')
  symlinkSync(join(root, 'not-connected'), join(second, 'sessions'), 'junction')
  assert.deepEqual(await gone(), [false, false])
  // An account's whole folder is away.
  rmSync(second, { recursive: true })
  assert.deepEqual(await gone(), [false, false])
})

test('nor of an agent that keeps its records elsewhere, or that is not looked into', async (t) => {
  homes(t)
  for (const command of ['wsl claude', 'wsl.exe -e claude', 'CLAUDE_CONFIG_DIR=/x claude', undefined]) assert.equal(await conversationGone('claude', ID, command), false)
  assert.equal(await conversationGone('claude', ID, '"C:\\tools\\claude.cmd" --verbose'), true)
  assert.equal(await conversationGone('grok', ID, 'grok'), false)
  assert.equal(await conversationGone('claude', '../x', 'claude'), false)
})
