import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pendingApprovals } from './main/approvals.ts'
import { streamEnded, streamEnterPlan, streamSend, streamSetOptions, streamStarted } from './main/claudeStreamSessions.ts'
import type { Terminal } from './main/sessionHost.ts'

/** A chat with what it wrote to the agent, and what the page was told of refused choices, of its mode and of its model. */
function chat(startedIn?: string) {
  const wrote: { request_id: string; request: { subtype: string } }[] = []
  const refused: unknown[] = []
  const modes: unknown[] = []
  const models: unknown[] = []
  const terminal = { pid: 1, write: (line: string) => void wrote.push(JSON.parse(line)), statusHook: () => {} } as unknown as Terminal
  const feed = streamStarted('s', terminal, (channel, _id, said) => {
    if (channel === 'stream:event' && (said as { kind: string }).kind === 'option-refused') refused.push(said)
    if (channel === 'agent:info') {
      const { permission, modelSet } = said as { permission?: string; modelSet?: string }
      if (modelSet) models.push(modelSet)
      else modes.push(permission)
    }
  }, () => {}, undefined, startedIn)
  /** `nth`: which of such requests it answers, the last one unless said. */
  const answer = (subtype: string, response: object, nth = -1) => {
    const id = wrote.filter((w) => w.request?.subtype === subtype).at(nth)!.request_id
    feed(JSON.stringify({ type: 'control_response', response: { request_id: id, ...response } }) + '\n')
  }
  /** The mode a plan shown now offers to go on in. */
  const planned = () => {
    feed(JSON.stringify({ type: 'control_request', request_id: 'plan', request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: '1. Write a.txt' } } }) + '\n')
    return pendingApprovals().find((r) => r.sessionId === 's')!.planMode
  }
  return { feed, refused, modes, models, answer, planned, end: () => streamEnded('s', terminal) }
}
const settle = () => new Promise((r) => setTimeout(r, 0))

test('a personal plan command keeps its arguments', async () => {
  const { answer, end } = chat()
  answer('initialize', { subtype: 'success', response: { commands: [{ name: 'plan', description: 'My workflow' }] } })
  assert.equal(await streamEnterPlan('s'), 'command')
  end()
})

test('a turn started while planning was being enabled leaves the mode on and the request waiting', async () => {
  const { answer, modes, end } = chat()
  const change = streamEnterPlan('s')
  assert.equal(streamSend('s', 'another message', []), true)
  answer('set_permission_mode', { subtype: 'success', response: {} })
  assert.equal(await change, 'busy')
  assert.deepEqual(modes, ['plan'])
  assert.equal(await streamEnterPlan('s'), 'busy')
  end()
})

test('planning waits for the permission response and keeps an existing plan mode', async () => {
  const { answer, modes, end } = chat()
  const first = streamEnterPlan('s')
  answer('set_permission_mode', { subtype: 'error', error: 'not available' })
  assert.equal(await first, false)
  assert.deepEqual(modes, [])
  const second = streamEnterPlan('s')
  answer('set_permission_mode', { subtype: 'success', response: {} })
  assert.equal(await second, true)
  assert.equal(await streamEnterPlan('s'), true)
  assert.deepEqual(modes, ['plan'])
  end()
})

test('a chat its settings start in another mode than Bypass permissions says so, once', () => {
  const { answer, refused, end } = chat('bypassPermissions')
  const hello = { subtype: 'success', response: { current_permission_mode: 'default' } }
  answer('initialize', hello)
  answer('initialize', hello)
  assert.deepEqual(refused, [{ kind: 'option-refused', vendor: 'claude', option: 'permission', asked: 'bypassPermissions', own: true }])
  end()
  // One taken up, or started in the mode it was asked for.
  for (const [startedIn, mode] of [[undefined, 'default'], ['bypassPermissions', 'bypassPermissions'], ['default', 'default']] as const) {
    const other = chat(startedIn)
    other.answer('initialize', { subtype: 'success', response: { current_permission_mode: mode } })
    assert.deepEqual(other.refused, [])
    other.end()
  }
})

test('a mode refused as it runs is said, and the mode before it is shown again', async () => {
  const { answer, refused, modes, end } = chat()
  answer('initialize', { subtype: 'success', response: { current_permission_mode: 'acceptEdits' } })
  await streamSetOptions('s', { permission: 'auto' })
  answer('set_permission_mode', { subtype: 'error', error: 'Cannot set permission mode to auto: auto mode disabled by settings' })
  await settle()
  assert.equal(refused.length, 1)
  assert.deepEqual(modes, ['acceptEdits', 'auto', 'acceptEdits'])
  end()
})

test('two modes chosen in a row and both refused go back to the one it runs in', async () => {
  const { answer, refused, modes, end } = chat()
  const error = { subtype: 'error', error: 'Cannot set permission mode: disabled by settings' }
  answer('initialize', { subtype: 'success', response: { current_permission_mode: 'acceptEdits' } })
  await streamSetOptions('s', { permission: 'auto' })
  await streamSetOptions('s', { permission: 'bypassPermissions' })
  answer('set_permission_mode', error, 0)
  await settle()
  assert.deepEqual(modes, ['acceptEdits', 'auto', 'bypassPermissions'])
  answer('set_permission_mode', error, 1)
  await settle()
  assert.deepEqual(modes, ['acceptEdits', 'auto', 'bypassPermissions', 'acceptEdits'])
  assert.equal(refused.length, 2)
  // The first of the two taken up is the one the second goes back to.
  await streamSetOptions('s', { permission: 'plan' })
  await streamSetOptions('s', { permission: 'auto' })
  answer('set_permission_mode', { subtype: 'success', response: {} }, 2)
  answer('set_permission_mode', error, 3)
  await settle()
  assert.equal(modes.at(-1), 'plan')
  end()
})

test('a plan is not offered to go on in a mode the settings refused', async () => {
  const error = { subtype: 'error', error: 'Cannot set permission mode to bypassPermissions: disabled by settings' }
  const hello = (mode: string) => ({ subtype: 'success', response: { current_permission_mode: mode } })
  // Bypass permissions refused after Plan was chosen, before it, and while planning.
  for (const order of ['after', 'before', 'planning'] as const) {
    const { answer, planned, end } = chat()
    answer('initialize', hello(order === 'planning' ? 'plan' : 'acceptEdits'))
    await streamSetOptions('s', { permission: 'bypassPermissions' })
    if (order === 'before') {
      answer('set_permission_mode', error)
      await settle()
    }
    if (order !== 'planning') await streamSetOptions('s', { permission: 'plan' })
    if (order !== 'before') answer('set_permission_mode', error, 0)
    if (order !== 'planning') answer('set_permission_mode', { subtype: 'success', response: {} })
    await settle()
    assert.equal(planned(), undefined, order)
    end()
  }
  // Started in another mode than asked for, said before or after Plan was chosen.
  for (const early of [true, false]) {
    const { feed, answer, planned, end } = chat('bypassPermissions')
    feed(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'x', permissionMode: 'bypassPermissions' }) + '\n')
    if (early) await streamSetOptions('s', { permission: 'plan' })
    answer('initialize', hello('default'))
    if (!early) await streamSetOptions('s', { permission: 'plan' })
    answer('set_permission_mode', { subtype: 'success', response: {} })
    await settle()
    assert.equal(planned(), undefined)
    end()
  }
  // Refused auto in a chat that never asks: that one is still offered.
  const kept = chat()
  kept.answer('initialize', hello('bypassPermissions'))
  await streamSetOptions('s', { permission: 'auto' })
  await streamSetOptions('s', { permission: 'plan' })
  kept.answer('set_permission_mode', { subtype: 'error', error: 'Cannot set permission mode to auto: auto mode disabled by settings' }, 0)
  kept.answer('set_permission_mode', { subtype: 'success', response: {} })
  await settle()
  assert.equal(kept.planned(), 'bypassPermissions')
  kept.end()
})

test('a mode it says it changed to as it runs is shown', () => {
  const { feed, answer, modes, end } = chat()
  answer('initialize', { subtype: 'success', response: { current_permission_mode: 'plan' } })
  const says = (permissionMode: string) => feed(JSON.stringify({ type: 'system', subtype: 'status', status: null, permissionMode, session_id: 'x' }) + '\n')
  says('plan')
  says('default')
  says('default')
  assert.deepEqual(modes, ['plan', 'manual'])
  end()
})

test('a mode chosen as it starts stays shown, though it says after that which one it started in', async () => {
  const { feed, answer, refused, modes, end } = chat()
  await streamSetOptions('s', { permission: 'default' })
  feed(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'x', permissionMode: 'auto' }) + '\n')
  answer('initialize', { subtype: 'success', response: { current_permission_mode: 'auto' } })
  answer('set_permission_mode', { subtype: 'success', response: {} })
  await settle()
  assert.deepEqual(modes, ['manual'])
  // Changed by itself later, it is shown.
  feed(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'x', permissionMode: 'plan' }) + '\n')
  assert.deepEqual(modes, ['manual', 'plan'])
  // One refused as it starts goes back to the mode it said it started in.
  await streamSetOptions('s', { permission: 'auto' })
  feed(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'x', permissionMode: 'acceptEdits' }) + '\n')
  answer('set_permission_mode', { subtype: 'error', error: 'Cannot set permission mode to auto: auto mode disabled by settings' })
  await settle()
  assert.deepEqual(modes, ['manual', 'plan', 'auto', 'acceptEdits'])
  assert.equal(refused.length, 1)
  end()
})

test('a chat changed back to its default model says which one that is at once', async () => {
  const { answer, models, end } = chat()
  const set = streamSetOptions('s', { model: null })
  answer('set_model', { subtype: 'success', response: { model: 'claude-sonnet-5-6' } })
  assert.deepEqual(await set, { ok: true, model: 'claude-sonnet-5-6' })
  assert.deepEqual(models, ['claude-sonnet-5-6'])
  end()
})

test('a model refused as it runs is said once, and again when it is chosen again', async () => {
  const { feed, answer, refused, end } = chat()
  const error = 'Model "opus" is restricted by your organization\'s settings. Using claude-opus-5-6 instead.'
  for (let n = 1; n <= 2; n++) {
    const set = streamSetOptions('s', { model: 'opus' })
    answer('set_model', { subtype: 'error', error })
    await set
    feed(JSON.stringify({ type: 'system', subtype: 'informational', content: error, model_restriction: { requested_model: 'opus', effective_model: 'claude-opus-5-6', at: 'switch' } }) + '\n')
    assert.equal(refused.length, n)
  }
  end()
})
