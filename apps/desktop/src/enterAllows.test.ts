// When Enter answers "Yes" to a permission card: each condition alone, and the count that starts again.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acpApproval, codexServerApproval, parsePermissionRequest, type ApprovalRequest } from '@oyakata/core'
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

test('a card whose Yes allows one thing once, and says all of it', () => {
  const claude = (tool_name: string, tool_input: unknown, permission_suggestions?: unknown) => parsePermissionRequest('a', 's', { tool_name, tool_input, permission_suggestions })!
  assert.equal(onceAndWhole(claude('Bash', { command: 'npm test' })), true)
  // Its wider choices stay beside Yes, which is for this time alone.
  assert.equal(onceAndWhole(claude('Bash', { command: 'npm test' }, [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }])), true)
  assert.equal(onceAndWhole(claude('ExitPlanMode', { plan: 'Do it' })), false)
  assert.equal(onceAndWhole(claude('AskUserQuestion', { questions: [] })), false)
  // More than the card holds: what is left out was not read.
  assert.equal(onceAndWhole(claude('Bash', { command: 'x'.repeat(4001) })), false)

  const acp = (kinds: string[], rawInput: unknown = { command: 'ls' }) => acpApproval('a', 's', {
    kind: 'permission', rpcId: 1, title: 'Run ls', rawInput, options: kinds.map((kind) => ({ kind, optionId: kind, name: kind })),
  } as unknown as Parameters<typeof acpApproval>[2])
  assert.equal(onceAndWhole(acp(['allow_once', 'allow_always', 'reject_once'])), true)
  assert.equal(onceAndWhole(acp(['allow_always', 'reject_once'])), false)
  assert.equal(onceAndWhole(acp(['allow_once'], 'x'.repeat(4001))), false)

  const codex = (more: object) => codexServerApproval('a', 's', { kind: 'approval', rpcId: 1, method: 'item/commandExecution/requestApproval', toolName: 'Shell', summary: 'ls', detail: 'ls', ...more } as unknown as Parameters<typeof codexServerApproval>[2])
  assert.equal(onceAndWhole(codex({})), true)
  for (const more of [{ grantRoot: 'C:/work' }, { moreFiles: 2 }, { diffUnavailable: true }, { detail: '… (12 more characters)\n- old\n+ new' }]) {
    assert.equal(onceAndWhole(codex(more)), false, JSON.stringify(more))
  }
  const permissions = codexServerApproval('a', 's', { kind: 'permissions', rpcId: 1, reason: 'why', preview: { network: true, read: [], write: [] }, permissions: {} } as unknown as Parameters<typeof codexServerApproval>[2])
  assert.equal(onceAndWhole(permissions), false)
  const asked: ApprovalRequest = { ...codex({}), mcpAsk: {} as NonNullable<ApprovalRequest['mcpAsk']> }
  assert.equal(onceAndWhole(asked), false)
})
