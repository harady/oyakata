import assert from 'node:assert/strict'
import { test } from 'node:test'
import { saysNoConversation, saysOpenElsewhere } from './conversationGone.ts'

const ID = '5a1e0000-4444-4222-8333-444455556666'
const OTHER = '5a1e0000-4444-4222-8333-444455557777'

test('the words of an agent that has no record of the conversation', () => {
  const claude = `No conversation found with session ID: ${ID}`
  assert.equal(saysNoConversation('claude', claude, ID), true)
  // A narrow terminal breaks it across lines, in the ID too.
  assert.equal(saysNoConversation('claude', '[resuming]\nNo conversation found with session\nID: 5a1e0000-4444-42\n22-8333-444455556666\nC:\\work>', ID), true)
  assert.equal(saysNoConversation('codex', `ERROR: No saved session found with ID ${ID}. Run \`codex resume\` without an ID to choose from existing sessions.`, ID), true)
  assert.equal(saysNoConversation('codex', `no rollout found for thread id ${ID}`, ID), true)
  assert.equal(saysNoConversation('codex', `failed to resolve rollout path \`/home/x/sessions/2026/12/01/rollout-2026-12-01T10-00-00-${ID}.jsonl\`: file does not exist`, ID), true)
})

test('nothing else is taken for it', () => {
  // Another conversation's, typed by hand in the same terminal.
  assert.equal(saysNoConversation('claude', `No conversation found with session ID: ${OTHER}`, ID), false)
  // Codex names these apart: one it cannot read, and one that was archived.
  assert.equal(saysNoConversation('codex', `failed to read thread: thread-store internal error: failed to read session metadata rollout-2026-12-01T10-00-00-${ID}.jsonl`, ID), false)
  assert.equal(saysNoConversation('codex', `session ${ID} is archived. Run \`codex unarchive ${ID}\` to unarchive it first.`, ID), false)
  assert.equal(saysNoConversation('codex', `failed to resolve rollout path \`/x/rollout-${OTHER}.jsonl\`: file does not exist; ${ID}`, ID), false)
  // Each agent's words are its own.
  assert.equal(saysNoConversation('codex', `No conversation found with session ID: ${ID}`, ID), false)
  assert.equal(saysNoConversation('grok', `No conversation found with session ID: ${ID}`, ID), false)
  assert.equal(saysNoConversation('claude', '', ID), false)
  assert.equal(saysNoConversation('claude', 'No conversation found with session ID: ', ''), false)
})

test('the words of Codex when another program has the conversation open', () => {
  const refused = `failed to initialize thread persistence: thread-store conflict: thread ${ID} already has an active writer`
  assert.equal(saysOpenElsewhere('codex', refused), true)
  assert.equal(saysOpenElsewhere('codex', `ERROR codex_core::session: Failed to create session: thread-store conflict: thread ${ID} already has an active writer\nThe connection closed.`), true)
  // Its answer alone, without what it logs.
  assert.equal(saysOpenElsewhere('codex', `thread ${ID} already has an active writer`), true)
  assert.equal(saysOpenElsewhere('claude', refused), false)
  assert.equal(saysOpenElsewhere('codex', 'thread-store conflict: something else'), false)
  assert.equal(saysOpenElsewhere('codex', ''), false)
})
