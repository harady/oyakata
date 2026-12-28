// The messages held as the app goes (src/main/sessionMail.ts): what is written then is what the file
// holds at the next start, also when an older write was about to be put in place.

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { AppState } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-mail-last-'))
after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
/** The first rename waits here until it is let go. */
const held = { asked: () => {}, done: () => {}, go: Promise.resolve() }
;(globalThis as { heldRename?: typeof held }).heldRename = held
loadAsBuilt({
  electron: `export const app = { getVersion: () => '0', getPath: () => ${JSON.stringify(dir)} }`,
  './telemetry': 'export const countUsage = () => {}',
  'node:fs/promises': `import * as real from 'fs/promises'
export * from 'fs/promises'
export const rename = async (from, to) => {
  const held = globalThis.heldRename
  held.asked()
  await held.go
  try { await real.rename(from, to) } finally { held.done() }
}`,
})

test('an older write about to be put in place does not land on the one written as the app goes', async () => {
  const mail = await import('./main/sessionMail.ts')
  const file = join(dir, 'held.json')
  const sessions = ['a', 'target'].map((id) => ({ id, title: id, vendor: 'claude', cwd: dir, launch: { permission: 'acceptEdits' } }))
  mail.startSessionMail({
    state: () => ({ sessions, workbenches: [] }) as unknown as AppState,
    status: () => 'working',
    agentEnded: () => false,
    archiveBlock: () => null,
    delegated: () => {},
    type: async () => true,
  }, file)
  await mail.restoreHeldMail()

  let letGo = () => {}
  held.go = new Promise((done) => (letGo = done))
  const asked = new Promise<void>((done) => (held.asked = done))
  const done = new Promise<void>((ended) => (held.done = ended))
  const send = (message: string) => mail.sessionsCommand('a', { kind: 'session-send', to: 'target', message })
  assert.equal((await send('<first>')).ok, true)
  await asked
  assert.equal((await send('<second>')).ok, true)
  mail.keepMailForNextStart()
  letGo()
  await done
  const kept = readFileSync(file, 'utf8')
  assert.ok(kept.includes('<first>') && kept.includes('<second>'), kept)
  assert.equal(existsSync(`${file}.part`), false)
})
