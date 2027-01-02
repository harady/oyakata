// When Enter answers "Yes" to a permission card: each condition alone, and the count that starts again.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePermissionRequest, plainHere, type ApprovalRequest } from '@oyakata/core'
import { mayAllow, onceAndWhole, plainPress, Steady, STEADY_MS, type Scene } from './renderer/src/enterAllows.ts'

const fine: Scene = {
  onceAndWhole: true, offersYes: true, answered: false, away: false, inView: true, seenToEnd: true, openOver: false, asksMore: false,
  nothingWritten: true, composing: false, keyboard: 'box', lent: false, waitsForPress: false, enterIsNewLine: false, cardsShown: 1,
}

test('Enter counts from the empty box, the conversation, or nowhere with one card on screen', () => {
  assert.equal(mayAllow(fine), true)
  assert.equal(mayAllow({ ...fine, cardsShown: 3 }), true)
  assert.equal(mayAllow({ ...fine, keyboard: 'conversation', cardsShown: 3 }), true)
  assert.equal(mayAllow({ ...fine, keyboard: 'nowhere' }), true)
})

test('any one condition that is not met is enough for it not to count', () => {
  const not: Partial<Scene>[] = [
    { onceAndWhole: false }, { offersYes: false }, { answered: true }, { away: true }, { inView: false }, { seenToEnd: false }, { openOver: true },
    { asksMore: true }, { nothingWritten: false }, { composing: true }, { keyboard: 'elsewhere' }, { lent: true }, { enterIsNewLine: true },
    { waitsForPress: true }, { keyboard: 'nowhere', waitsForPress: true }, { keyboard: 'nowhere', cardsShown: 2 }, { keyboard: 'nowhere', cardsShown: 0 },
  ]
  for (const one of not) assert.equal(mayAllow({ ...fine, ...one }), false, JSON.stringify(one))
  // Where Enter starts a new line, that is only so in the box.
  assert.equal(mayAllow({ ...fine, enterIsNewLine: true, keyboard: 'conversation' }), true)
})

test('only a plain press of Enter counts', () => {
  const press = { key: 'Enter', repeat: false, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, isComposing: false, keyCode: 13, defaultPrevented: false, isTrusted: true }
  assert.equal(plainPress(press, false), true)
  assert.equal(plainPress(press, true), false)
  for (const one of [{ key: ' ' }, { repeat: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { metaKey: true }, { isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }, { isTrusted: false }]) {
    assert.equal(plainPress({ ...press, ...one }, false), false, JSON.stringify(one))
  }
})

test('everything has to be fine for a while without a break, on the same card in the same place', () => {
  const steady = new Steady()
  assert.equal(steady.left(0), null)
  steady.see(true, 'a', 1000)
  assert.equal(steady.left(1000), STEADY_MS)
  steady.see(true, 'a', 1499)
  assert.equal(steady.left(1499), 1)
  assert.equal(steady.left(1500), 0)
  steady.see(true, 'b', 1600)
  assert.equal(steady.left(1600), STEADY_MS)
  steady.see(false, 'b', 1700)
  assert.equal(steady.left(9000), null)
  steady.see(true, 'b', 9000)
  assert.equal(steady.left(9000), STEADY_MS)
  steady.again()
  assert.equal(steady.left(9600), null)
})

// Which requests carry the mark is tested with their readers, in plainYes.test.ts of core.
test('only a card marked as said whole, and that holds all of it', () => {
  const plain = plainHere(parsePermissionRequest('a', 's', { tool_name: 'Bash', tool_input: { command: 'npm test' }, cwd: '/work' })!, '/work')
  assert.equal(onceAndWhole(plain), true)
  assert.equal(onceAndWhole({ ...plain, plainYes: undefined }), false)
  // Its wider choices stay beside Yes, which is for this time alone.
  assert.equal(onceAndWhole({ ...plain, suggestions: [{ label: 'Yes, and auto-accept edits', update: {} }] }), true)
  const not: Partial<ApprovalRequest>[] = [
    { detail: 'x\n… (12 more characters)' }, { detail: '… (12 more characters)\n- old\n+ new' }, { detail: 'x\n…' }, { detail: '…\n  x\n+ y' },
    { grantRoot: 'C:/work' }, { moreFiles: 2 }, { diffUnavailable: true }, { answerInTerminal: true }, { questions: [] }, { plan: '' },
    { yesLabel: 'Always allow' }, { planText: 'Do it' }, { outsideSandbox: true }, { runsIn: '/w' }, { connection: { host: 'a', address: 'a' } }, { appWords: ['summary'] }, { reason: 'So\u200b' }, { aNewField: false } as object,
    { turnPermissions: { network: true, read: [], write: [] } }, { mcpAsk: {} as NonNullable<ApprovalRequest['mcpAsk']> },
  ]
  for (const one of not) assert.equal(onceAndWhole({ ...plain, ...one }), false, JSON.stringify(one))
})

test('a card with a letter shown as its code is answered with its buttons', () => {
  const ask = (tool_name: string, tool_input: Record<string, unknown>) => plainHere(parsePermissionRequest('a', 's', { tool_name, tool_input, cwd: '/work' })!, '/work')
  const bash = (command: string) => onceAndWhole(ask('Bash', { command }))
  for (const fine of ['npm test\n\techo "✓ ⚠️ 👨‍👩‍👧"', 'git commit -m "直しと é"']) assert.equal(bash(fine), true, fine)
  for (const letter of ['\u202e', '\u2066', '\u200b', '\u200d', '\u00ad', '\ufe0f', '\u00a0', '\u3000', '\u2028', '\r', '\u001b', '\u{e0041}']) assert.equal(bash(`echo a${letter}b`), false, JSON.stringify(letter))
  // A wide space is a space in what is written to a file.
  const write = (content: string) => onceAndWhole(ask('Write', { file_path: '/w/a.md', content }))
  assert.equal(write('　設定 ok'), true)
  assert.equal(write('a\u00a0b'), false)
  assert.equal(write('a\u202eb'), false)
  assert.equal(onceAndWhole(ask('Bash', { command: 'npm test', description: 'Run\u200b tests' })), false)
  assert.equal(onceAndWhole(ask('mcp__notes__add', { text: 'a\u202eb' })), false)
  assert.equal(onceAndWhole({ ...ask('Bash', { command: 'npm test' }), subagent: 'Explore\u202e' }), false)
})
