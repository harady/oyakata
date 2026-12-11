import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { SecretRequest } from '@oyakata/core'
import { answerSecret, holdSecret, pendingSecrets, releaseSecrets, secretFolderName, setupSecrets, sweepSecrets } from './main/secrets.ts'

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'secrets-'))
  const shown: SecretRequest[] = []
  const cleared: string[] = []
  setupSecrets(() => dir, { request: (r) => shown.push(r), cleared: (id) => cleared.push(id) })
  return { dir, shown, cleared }
}

test('the value goes to a file, and the agent is told only where', async () => {
  const { dir, shown, cleared } = setup()
  const held = holdSecret('s1', { kind: 'secret-request', label: 'Token', reason: 'To push' })
  assert.equal(shown.length, 1)
  assert.equal(pendingSecrets().length, 1)
  assert.equal(answerSecret(shown[0]!.id, 'hunter2-value'), true)
  const reply = await held
  assert.equal(reply.ok, true)
  assert.ok(!reply.message.includes('hunter2-value'))
  const file = reply.message.match(/file (.+?),/)?.[1]
  assert.ok(file && file.startsWith(dir))
  assert.equal(readFileSync(file!, 'utf8'), 'hunter2-value')
  if (process.platform !== 'win32') assert.equal(statSync(file!).mode & 0o777, 0o600)
  assert.deepEqual(cleared, [shown[0]!.id])
  assert.equal(pendingSecrets().length, 0)
  // A second answer to the same card is not taken.
  assert.equal(answerSecret(shown[0]!.id, 'again'), false)
})

test('declined, empty, too long, and not asked for are not saved', async () => {
  const { dir, shown } = setup()
  const held = holdSecret('s2', { kind: 'secret-request', label: 'Key' })
  assert.equal(answerSecret(shown[0]!.id, ''), false)
  assert.equal(answerSecret(shown[0]!.id, 'x'.repeat(30_000)), false)
  assert.equal(answerSecret(shown[0]!.id, 42), false)
  assert.equal(answerSecret('nope', 'v'), false)
  assert.equal(answerSecret(shown[0]!.id, null), true)
  const reply = await held
  assert.equal(reply.ok, false)
  assert.match(reply.message, /declined/)
  assert.equal(existsSync(join(dir, 's2')), false)
})

test('one request at a time in a session; a session that ends takes its card and files', async () => {
  const { dir, shown } = setup()
  const first = holdSecret('s3', { kind: 'secret-request', label: 'A' })
  const second = await holdSecret('s3', { kind: 'secret-request', label: 'B' })
  assert.equal(second.ok, false)
  releaseSecrets('s3')
  const cancelled = await first
  assert.match(cancelled.message, /cancelled/)
  const held = holdSecret('s3', { kind: 'secret-request', label: 'C' })
  answerSecret(shown.at(-1)!.id, 'v')
  await held
  assert.equal(readdirSync(join(dir, 's3')).length, 1)
  releaseSecrets('s3')
  assert.equal(existsSync(join(dir, 's3')), false)
})

test('the sweep removes files older than a day and the folders of sessions that are gone', async () => {
  const { dir, shown } = setup()
  const held = holdSecret('s4', { kind: 'secret-request', label: 'K' })
  answerSecret(shown[0]!.id, 'v')
  const reply = await held
  const file = reply.message.match(/file (.+?),/)![1]!
  writeFileSync(join(dir, 'gone-file'), 'x')
  sweepSecrets((name) => name === secretFolderName('s4'))
  assert.equal(existsSync(file), true)
  assert.equal(existsSync(join(dir, 'gone-file')), false, 'whatever is not a known session\'s goes')
  const old = new Date(Date.now() - 25 * 60 * 60_000)
  utimesSync(file, old, old)
  sweepSecrets((name) => name === secretFolderName('s4'))
  assert.equal(existsSync(file), false)
  writeFileSync(join(dir, 's4', 'again'), 'x')
  sweepSecrets(() => false)
  assert.equal(existsSync(join(dir, 's4')), false)
})
