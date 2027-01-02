import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { claudeOpenElsewhere, processStartedAt } from './main/claudeOpenElsewhere.ts'
import { claudeConversationInUse } from './main/claudeResume.ts'

const ID = '5a1e0000-4444-4222-8333-444455556666'
const OTHER = '5a1e0000-4444-4222-8333-444455557777'
/** No process has it: Windows numbers are multiples of 4, and it is over what Linux and macOS give. */
const NO_PROCESS = 99_999_999
const NOW = Date.now()

function records(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'oyakata-open-elsewhere-'))
  const was = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = home
  t.after(() => {
    if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = was
    rmSync(home, { recursive: true, force: true })
  })
  mkdirSync(join(home, 'sessions'))
  return (pid: number, record: unknown) => writeFileSync(join(home, 'sessions', `${pid}.json`), typeof record === 'string' ? record : JSON.stringify(record))
}
const startedAt = (at: number | null) => async () => at
/**
 * Asked again until the system has answered when a process started: on a busy machine the program that
 * is asked can take longer to start than it is waited for, and "cannot be told" is then the answer.
 */
async function answered<T>(ask: () => Promise<T>, yet: (answer: T) => boolean): Promise<T> {
  let answer = await ask()
  for (let again = 0; again < 20 && yet(answer); again++) answer = await ask()
  return answer
}

test('a conversation a running process has open', async (t) => {
  const put = records(t)
  assert.equal(await claudeOpenElsewhere(ID, startedAt(NOW)), false)
  put(process.pid, { pid: process.pid, sessionId: ID, startedAt: NOW })
  assert.equal(await claudeOpenElsewhere(ID, startedAt(NOW - 2000)), true)
  assert.equal(await claudeOpenElsewhere(OTHER, startedAt(NOW - 2000)), false)
})

test('a record left behind is not taken for one', async (t) => {
  const put = records(t)
  put(NO_PROCESS, { pid: NO_PROCESS, sessionId: ID, startedAt: NOW })
  assert.equal(await claudeOpenElsewhere(ID, startedAt(NOW)), false)
  // Its number went to a program started since.
  put(process.pid, { pid: process.pid, sessionId: ID, startedAt: NOW - 3_600_000 })
  assert.equal(await claudeOpenElsewhere(ID, startedAt(NOW)), false)
})

test('nor is one that cannot be told', async (t) => {
  const put = records(t)
  put(process.pid, { pid: process.pid, sessionId: ID, startedAt: NOW })
  assert.equal(await claudeOpenElsewhere(ID, startedAt(null)), false)
  assert.equal(await claudeOpenElsewhere(ID, () => Promise.reject(new Error('no'))), false)
  put(process.pid, { pid: process.pid, sessionId: ID })
  assert.equal(await claudeOpenElsewhere(ID, startedAt(NOW)), false)
  put(process.pid, '{"pid":')
  assert.equal(await claudeOpenElsewhere(ID, startedAt(NOW)), false)
})

test('a conversation asked for by a launch: refused unless its record is surely left behind', async (t) => {
  const put = records(t)
  assert.equal(await claudeConversationInUse(ID), false)
  put(process.pid, { pid: process.pid, sessionId: ID, startedAt: NOW })
  assert.equal(await claudeConversationInUse(ID), true)
  // When it was written is not known: taken for a live one.
  put(process.pid, { pid: process.pid, sessionId: ID })
  assert.equal(await claudeConversationInUse(ID), true)
  // Its number went to a program started since.
  put(process.pid, { pid: process.pid, sessionId: ID, startedAt: NOW - 86_400_000 })
  // Refused for as long as that cannot be told, as it should be.
  assert.equal(await answered(() => claudeConversationInUse(ID), (inUse) => inUse), false)
  put(process.pid, '{"pid":')
  await assert.rejects(claudeConversationInUse(ID))
})

test('a conversation asked for by a launch is refused while the system cannot say when its process started', async (t) => {
  const put = records(t)
  // Old enough to be passed over, were the answer that the process started since.
  put(process.pid, { pid: process.pid, sessionId: ID, startedAt: NOW - 86_400_000 })
  assert.equal(await claudeConversationInUse(ID, startedAt(NOW)), false)
  assert.equal(await claudeConversationInUse(ID, startedAt(null)), true)
  assert.equal(await claudeConversationInUse(ID, () => Promise.reject(new Error('no'))), true)
})

test('when a process started, asked of the system', async () => {
  const at = await answered(() => processStartedAt(process.pid), (answer) => answer === null)
  assert.ok(at !== null && Math.abs(at - (Date.now() - process.uptime() * 1000)) < 10_000, String(at))
  assert.equal(await processStartedAt(NO_PROCESS), null)
})
