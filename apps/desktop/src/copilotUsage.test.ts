// GitHub Copilot's use of the month is asked of its CLI, started for a moment (main/copilotUsage.ts).
// A stand-in answers here: no real one is started.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { askCopilot } from './main/copilotUsage.ts'

/** Answers each question with what the test gives for its method; `answers` null says words and ends. */
const standIn = (answers: Record<string, object> | null, folderFile: string) => `
import { writeFileSync } from 'node:fs'
writeFileSync(${JSON.stringify(folderFile)}, process.cwd())
const answers = ${JSON.stringify(answers)}
if (!answers) { console.log("error: unknown option '--headless'"); process.exit(1) }
let text = ''
process.stdin.on('data', (d) => {
  text += d
  for (let m; (m = /^Content-Length: (\\d+)\\r\\n\\r\\n/.exec(text)) && text.length >= m[0].length + Number(m[1]); ) {
    const { id, method } = JSON.parse(text.slice(m[0].length, m[0].length + Number(m[1])))
    text = text.slice(m[0].length + Number(m[1]))
    // A word of its own first, as the real one says now and then.
    for (const said of [{ method: 'account.authChanged', params: {} }, { id, ...answers[method] }]) {
      const b = JSON.stringify({ jsonrpc: '2.0', ...said })
      process.stdout.write('Content-Length: ' + Buffer.byteLength(b) + '\\r\\n\\r\\n' + b)
    }
  }
}).on('end', () => process.exit(0))
`

async function ask(answers: Record<string, object> | null) {
  const folder = mkdtempSync(join(tmpdir(), 'oyakata-test-'))
  try {
    const script = join(folder, 'copilot.mjs')
    writeFileSync(script, standIn(answers, join(folder, 'ran-in')))
    const reading = await askCopilot(`"${process.execPath}" "${script}"`)
    const ranIn = readFileSync(join(folder, 'ran-in'), 'utf8')
    for (let i = 0; i < 50 && existsSync(ranIn); i++) await new Promise((r) => setTimeout(r, 100))
    assert.equal(existsSync(ranIn), false, 'the folder it ran in is gone')
    return reading && { state: reading.state, windows: reading.windows, detail: reading.detail }
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  }
}

const connect = { result: { ok: true } }

test('the month is read from the answer', async () => {
  const quota = { result: { meters: [{ id: 'premium_interactions', percentRemaining: 30, unlimited: false, windowDuration: 'P1M' }], quotaSnapshots: {} } }
  assert.deepEqual(await ask({ connect, 'account.getQuota': quota }), { state: 'ok', windows: [{ label: 'Month', usedPercent: 70, resetsAt: null }], detail: undefined })
})

test('signed out, an error, and a version that does not know the question are told apart, with no number', async () => {
  const error = (message: string) => ({ error: { code: -32603, message } })
  assert.equal((await ask({ connect, 'account.getQuota': error('Request account.getQuota failed with message: Not authenticated. Please authenticate first.') }))?.state, 'signed-out')
  const lost = { state: 'unavailable', windows: [], detail: 'The last reading could not be taken.' }
  assert.deepEqual(await ask({ connect, 'account.getQuota': error('sample connection failure') }), lost)
  assert.deepEqual(await ask({ connect: error('Method not found') }), lost)
  const old = await ask(null)
  assert.equal(old?.state, 'unavailable')
  assert.deepEqual(old?.windows, [])
})

test('a program that is not here is not started', async () => {
  assert.equal(await askCopilot('oyakata-no-such-copilot'), null)
})
