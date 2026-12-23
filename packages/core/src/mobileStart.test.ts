import assert from 'node:assert/strict'
import test from 'node:test'
import { mobileStartOptions, phonePermissions } from './mobileStart.ts'
import { createInitialState } from './index.ts'
import { updateSettings } from './settings.ts'

const settingsWith = (patch: Parameters<typeof updateSettings>[1]) => updateSettings(createInitialState(), patch).settings
const models = [
  { id: 'opus', label: 'Opus (latest)', model: 'opus-5', efforts: ['low', 'high', 'max'], defaultEffort: 'high' },
  { id: 'old', label: 'Old', more: true, efforts: ['low'] },
]

test('a phone is offered a mode that never asks only where the settings allow it', () => {
  const ids = (settings: ReturnType<typeof settingsWith>, vendor: 'claude' | 'codex' | 'shell') => phonePermissions(settings, vendor).map((p) => p.id)
  assert.ok(ids(undefined, 'claude').includes('bypassPermissions'))
  const forbidden = settingsWith({ allowSkippingPermissions: false })
  assert.deepEqual(ids(forbidden, 'claude'), ['manual', 'acceptEdits', 'plan', 'auto'])
  assert.deepEqual(ids(forbidden, 'codex'), ['read-only', 'workspace-write'])
  assert.deepEqual(ids(undefined, 'shell'), [])
})

test('each model comes with its own efforts, and with what applies when nothing is chosen', () => {
  const options = mobileStartOptions(undefined, 'claude', { models, defaults: { model: 'opus', permission: 'plan' } }, undefined)
  assert.deepEqual(options.models, [
    { id: 'opus', label: 'Opus (latest)', efforts: ['low', 'high', 'max'], effort: 'high' },
    { id: 'old', label: 'Old', efforts: ['low'], more: true },
  ])
  assert.deepEqual(options.standard, { efforts: ['low', 'high', 'max'], effort: 'high', model: 'Opus (latest)', permission: 'Plan mode' })
})

test('what the app starts it with goes before what the agent does by itself', () => {
  const { standard } = mobileStartOptions(undefined, 'claude', { models, defaults: { model: 'opus', permission: 'plan' } }, { model: 'old', effort: 'low', permission: 'manual' })
  assert.deepEqual(standard, { efforts: ['low'], effort: 'low', model: 'Old', permission: 'Ask permissions' })
})

test('an agent that takes no options is offered none', () => {
  assert.deepEqual(mobileStartOptions(undefined, 'shell', { models: [], defaults: {} }, undefined), { models: [], permissions: [], standard: { efforts: [] } })
})
