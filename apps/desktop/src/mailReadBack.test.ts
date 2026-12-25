import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { sessionMailBundleText, sessionMailText, type MailCheck } from '@oyakata/core'
import { missingIn } from './main/mailReadBack.ts'

const check = (id: string, words: string, offset = 0): MailCheck => ({
  id, text: sessionMailText({ title: 'Sender', vendor: 'claude' }, words), offset,
  from: { id: 's_a', title: 'Sender' }, to: 's_b', at: 100, conversation: 'abc',
})
const claude = (text: string) => JSON.stringify({ type: 'user', uuid: 'one', message: { role: 'user', content: text } }) + '\n'
const codex = (text: string) => JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } }) + '\n'

for (const vendor of ['claude', 'codex'] as const) {
  test(vendor + ' checks full messages after the handoff point, counting each copy just once', async (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'mail-check-'))
    t.after(() => rmSync(folder, { recursive: true, force: true }))
    const file = join(folder, 'conversation.jsonl')
    const record = vendor === 'claude' ? claude : codex
    const old = record(check('old', 'one').text)
    const start = Buffer.byteLength(old)
    const first = check('a', 'one', start)
    const second = check('b', 'another', start)
    const third = check('c', 'one', start)
    const fourth = check('d', 'other words', start)
    const checks = [first, second, third, fourth]
    writeFileSync(file, old + record(sessionMailBundleText([first.text, second.text])))
    assert.deepEqual(await missingIn(file, vendor, checks), [third, fourth])
    writeFileSync(file, old)
    assert.deepEqual(await missingIn(file, vendor, checks), checks)
    writeFileSync(file, old + '{"unfinished"')
    assert.deepEqual(await missingIn(file, vendor, checks), [])
    writeFileSync(file, '')
    assert.deepEqual(await missingIn(file, vendor, checks), [])
  })
}
