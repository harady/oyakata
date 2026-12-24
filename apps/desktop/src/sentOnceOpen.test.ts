import assert from 'node:assert/strict'
import { test } from 'node:test'
import { acpEnded, acpOpening, acpSend, acpStarted } from './main/acpSessions.ts'
import { sentOnceOpen, type OnceOpen } from './main/sentOnceOpen.ts'
import type { Terminal } from './main/sessionHost.ts'

const rpc = (o: Record<string, unknown>) => JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n'

/** A chat over ACP whose agent has been asked to open its conversation. */
function openingChat(id: string) {
  const lines: Record<string, unknown>[] = []
  const terminal = { pid: 1, write: (data: string) => void lines.push(JSON.parse(data) as Record<string, unknown>) } as unknown as Terminal
  const feed = acpStarted(id, terminal, { vendor: 'grok', cwd: '/repo', version: '0.1.0' }, {
    onSession: () => {}, onStatus: () => {}, onCommands: () => {}, onInfo: () => {}, onFailed: () => {},
  })
  feed(rpc({ id: lines.at(-1)!.id, result: { protocolVersion: 1 } }))
  return {
    prompts: () => lines.filter((l) => l.method === 'session/prompt').map((l) => JSON.stringify(l.params)),
    opens: () => feed(rpc({ id: lines.at(-1)!.id, result: { sessionId: '0a0b0c0d-2222-7222-8333-944455566677' } })),
    ends: () => acpEnded(id, terminal),
  }
}
const pending = Symbol('pending')
const soFar = (sent: Promise<boolean>) => Promise.race([sent, new Promise((r) => setTimeout(r, 20, pending))])

test('a message sent as the conversation opens is said to be sent once the agent has it', async () => {
  const chat = openingChat('s_opens')
  try {
    assert.equal(acpOpening('s_opens'), true)
    const sent = sentOnceOpen(5000, (kept) => acpSend('s_opens', 'yes, publish', [], 'answer', kept))
    assert.equal(await soFar(sent), pending)
    assert.deepEqual(chat.prompts(), [])
    chat.opens()
    assert.equal(await sent, true)
    assert.equal(acpOpening('s_opens'), false)
    assert.equal(chat.prompts().length, 1)
    assert.match(chat.prompts()[0]!, /yes, publish/)
  } finally {
    chat.ends()
  }
})

test('one whose agent ends before the conversation opens is said not to be sent', async () => {
  const chat = openingChat('s_ends')
  const sent = sentOnceOpen(5000, (kept) => acpSend('s_ends', 'yes, publish', [], 'answer', kept))
  chat.ends()
  assert.equal(await sent, false)
  assert.deepEqual(chat.prompts(), [])
})

test('one said not to be sent as it took too long is not given later, and those after it are', async () => {
  const chat = openingChat('s_late')
  try {
    const sent = sentOnceOpen(10, (kept) => acpSend('s_late', 'too late', [], 'answer', kept))
    assert.equal(acpSend('s_late', 'written in the chat', []), true)
    assert.equal(await sent, false)
    chat.opens()
    assert.equal(chat.prompts().length, 1)
    assert.match(chat.prompts()[0]!, /written in the chat/)
  } finally {
    chat.ends()
  }
})

test('one that cannot be kept is said not to be sent at once', async () => {
  let kept: OnceOpen | undefined
  assert.equal(await sentOnceOpen(5000, (k) => ((kept = k), false)), false)
  assert.equal(kept!.goes(), false)
})
