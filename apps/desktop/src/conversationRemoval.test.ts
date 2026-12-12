import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { codexHomeOfFile, codexIdOfFile, removeConversation, type RemovalDeps } from './main/conversationRemoval.ts'

const ID = '0199a3c2-1b2d-7e4f-9a10-0123456789ab'

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'oyakata-removal-'))
  const trashed: string[] = []
  const asked: [string, string][] = []
  const deps: RemovalDeps = {
    trash: async (path) => { trashed.push(path); rmSync(path, { recursive: true }) },
    codexDelete: async (id, home) => { asked.push([id, home]) },
  }
  return { root, trashed, asked, deps }
}

test('a Claude Code conversation goes to the Trash, what is beside it first', async () => {
  const { root, trashed, deps } = setup()
  const beside = join(root, ID)
  const file = `${beside}.jsonl`
  mkdirSync(join(beside, 'subagents'), { recursive: true })
  writeFileSync(file, '{}\n')
  assert.equal(await removeConversation({ file, vendor: 'claude' }, deps), true)
  assert.deepEqual(trashed, [beside, file])
  rmSync(root, { recursive: true, force: true })
})

test('the conversation stays when the Trash refuses what is beside it', async () => {
  const { root, deps } = setup()
  const file = join(root, `${ID}.jsonl`)
  mkdirSync(join(root, ID))
  writeFileSync(file, '{}\n')
  await assert.rejects(removeConversation({ file, vendor: 'claude' }, { ...deps, trash: async () => { throw new Error('no Trash') } }))
  assert.equal(existsSync(file), true)
  rmSync(root, { recursive: true, force: true })
})

test('a Codex conversation is deleted by Codex, in the folder that holds it', async () => {
  const { root, trashed, asked, deps } = setup()
  const day = join(root, 'sessions', '2026', '11', '29')
  const file = join(day, `rollout-2026-11-29T10-00-00-${ID}.jsonl`)
  mkdirSync(day, { recursive: true })
  writeFileSync(file, '{}\n')
  assert.equal(codexIdOfFile(file), ID)
  assert.equal(codexHomeOfFile(file), root)
  // Codex leaving the file there is a failure, not a success.
  assert.equal(await removeConversation({ file, vendor: 'codex' }, deps), false)
  assert.equal(await removeConversation({ file, vendor: 'codex' }, { ...deps, codexDelete: async () => rmSync(file) }), true)
  assert.deepEqual(asked, [[ID, root]])
  assert.deepEqual(trashed, [])
  rmSync(root, { recursive: true, force: true })
})

test('a Codex file with no ID or outside a sessions folder is left alone', async () => {
  const { root, asked, deps } = setup()
  const file = join(root, 'notes.jsonl')
  writeFileSync(file, '{}\n')
  assert.equal(await removeConversation({ file, vendor: 'codex' }, deps), false)
  assert.deepEqual(asked, [])
  assert.equal(existsSync(file), true)
  rmSync(root, { recursive: true, force: true })
})
