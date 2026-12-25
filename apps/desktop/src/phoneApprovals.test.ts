// The phone's page is given the whole list of open prompts each time its stream is back.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const page = globalThis as unknown as Record<string, unknown>
const nothing = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
Object.assign(page, { window: page, localStorage: nothing, sessionStorage: nothing, addEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {} }) })
const { installPhoneBridge, takeApprovalEvent } = await import('./renderer/src/mobile/bridge.ts')

test('a prompt still open when the stream is back is not cleared, one answered meanwhile is', () => {
  installPhoneBridge()
  const cleared: string[] = []
  const asked: string[] = []
  const app = (page as unknown as { oyakata: { onApprovalCleared(l: (id: string) => void): void; onApprovalRequest(l: (r: { id: string }) => void): void } }).oyakata
  app.onApprovalCleared((id) => cleared.push(id))
  app.onApprovalRequest((r) => asked.push(r.id))
  const prompt = (id: string) => ({ id, sessionId: `s_${id}` })
  takeApprovalEvent({ kind: 'approvals', approvals: [prompt('a'), prompt('b')] })
  takeApprovalEvent({ kind: 'approvals', approvals: [prompt('b'), prompt('c')] })
  assert.deepEqual(cleared, ['a'])
  assert.deepEqual(asked, ['a', 'b', 'b', 'c'])
})
