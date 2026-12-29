import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { SECRET_GONE_MS, SECRET_POLL_MS, SECRET_WAIT_MS, type SecretRequest } from '@oyakata/core'
import { answerSecret, holdSecret, pendingSecrets, releaseSecrets, secretFolderName, setupSecrets, sweepSecrets } from './main/secrets.ts'

const pathIn = (message: string): string => message.match(/file (.+?)[,:] /)![1]!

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

const ask = (label: string) => ({ kind: 'secret-request' as const, label })
const again = (id: string) => ({ kind: 'secret-wait' as const, id })

test('a long wait is answered in pieces, and the value given in any of them reaches the one who asked', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { shown } = setup()
  const first = holdSecret('p1', ask('K'), true)
  t.mock.timers.tick(SECRET_POLL_MS)
  const still = await first
  assert.equal(still.pending, shown[0]!.id)
  // Given between two calls: kept for the next.
  assert.equal(answerSecret(shown[0]!.id, 'v'), true)
  assert.equal(answerSecret(shown[0]!.id, 'w'), false)
  const reply = await holdSecret('p1', again(still.pending!), true)
  assert.equal(reply.ok, true)
  assert.equal(readFileSync(pathIn(reply.message), 'utf8'), 'v')
  // Taken once.
  assert.equal((await holdSecret('p1', again(still.pending!), true)).ok, false)
})

test('the answer to one request never goes to another, or to another session', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { shown } = setup()
  const first = holdSecret('p2', ask('A'), true)
  const id = shown[0]!.id
  assert.match((await holdSecret('other', again(id), true)).message, /cancelled/)
  assert.match((await holdSecret('p2', ask('B'), true)).message, /already open/)
  // Nobody asks again: the card is taken down, and a new request starts clean.
  t.mock.timers.tick(SECRET_POLL_MS)
  await first
  t.mock.timers.tick(SECRET_GONE_MS)
  assert.equal(pendingSecrets().some((r) => r.id === id), false)
  assert.equal(answerSecret(id, 'late'), false)
  const next = holdSecret('p2', ask('B'), true)
  assert.match((await holdSecret('p2', again(id), true)).message, /cancelled/)
  answerSecret(shown.at(-1)!.id, null)
  assert.match((await next).message, /declined/)
})

test('a session that stops and the ten minutes end a waiting request', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { shown } = setup()
  const stopped = holdSecret('p3', ask('A'), true)
  releaseSecrets('p3')
  assert.match((await stopped).message, /cancelled/)
  let reply = await (async () => {
    const call = holdSecret('p3', ask('B'), true)
    t.mock.timers.tick(SECRET_POLL_MS)
    return call
  })()
  for (let waited = SECRET_POLL_MS; reply.pending; waited += SECRET_POLL_MS) {
    assert.ok(waited <= SECRET_WAIT_MS, 'it ends')
    const call = holdSecret('p3', again(shown.at(-1)!.id), true)
    t.mock.timers.tick(SECRET_POLL_MS)
    reply = await call
  }
  assert.match(reply.message, /did not answer in time/)
  // Saved between two calls, then the session stops: neither the file nor the word of it is left.
  const call = holdSecret('p3', ask('C'), true)
  t.mock.timers.tick(SECRET_POLL_MS)
  const still = await call
  answerSecret(still.pending!, 'v')
  releaseSecrets('p3')
  assert.match((await holdSecret('p3', again(still.pending!), true)).message, /cancelled/)
})

test('a command of an earlier version is told where the value will be, and the card stays', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { shown } = setup()
  const call = holdSecret('p4', ask('K'))
  t.mock.timers.tick(SECRET_POLL_MS)
  const told = await call
  assert.equal(told.ok, false)
  assert.equal(told.pending, undefined)
  const path = pathIn(told.message)
  assert.equal(existsSync(path), false)
  assert.equal(answerSecret(shown[0]!.id, 'v'), true)
  assert.equal(readFileSync(path, 'utf8'), 'v')
})
