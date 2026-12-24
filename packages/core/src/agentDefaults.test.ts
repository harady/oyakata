import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  defaultToAskFor,
  findRunningModel,
  modelNameFromId,
  sameModel,
  claudeDefaultPermission,
  claudeDefaults,
  codexDefaults,
  defaultEffort,
  effortChoices,
  findModel,
  grokDefaults,
  ignoresFastMode,
  parseClaudeAuth,
  parseClaudeModelCatalog,
} from './index.ts'

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']

// The shape of Claude Code's cache/model-catalog/<org>-…-cc.json, trimmed.
const CATALOG = JSON.stringify({
  version: 2,
  catalog: {
    surface: 'cc',
    config: {
      id: 'cc',
      models: [
        { id: 'claude-opus-5-5', name: 'Opus 5.5', short_name: 'Opus', section: 'main', runtime: { effort_levels: LEVELS, default_effort: 'medium' } },
        { id: 'claude-fable-5-2', name: 'Fable 5.2', short_name: 'Fable', section: 'main', runtime: { effort_levels: LEVELS, default_effort: 'medium' } },
        { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', short_name: 'Sonnet', section: 'main', runtime: { effort_levels: LEVELS, default_effort: 'medium' } },
        { id: 'claude-haiku-5-5', name: 'Haiku 5.5', short_name: 'Haiku', section: 'main', runtime: { effort_levels: LEVELS, default_effort: 'medium' } },
        { id: 'claude-sonnet-5-4', name: 'Sonnet 5.4', short_name: 'Sonnet', section: 'main', runtime: { effort_levels: LEVELS, default_effort: 'medium' } },
        { id: 'claude-opus-4-6', name: 'Opus 4.6', short_name: 'Opus', section: 'overflow', runtime: { effort_levels: ['low', 'medium', 'high', 'max'], default_effort: 'high' } },
        { id: 'bad id; rm -rf', name: 'Broken' },
      ],
      provider_alias_targets: {
        fable: { default: 'claude-fable-5-2', per_provider: { gateway: 'claude-fable-5' } },
        haiku: { default: 'claude-haiku-5-5' },
        opus: { default: 'claude-opus-5-5', per_provider: { foundry: 'claude-opus-4-6' } },
        sonnet: { default: 'claude-sonnet-5-5' },
      },
    },
    state: { id: 'cc', model: 'claude-opus-5-5', selection_source: 'user_setting' },
  },
})

test('Claude Code’s catalog names the model each alias points to, in its own order', () => {
  const catalog = parseClaudeModelCatalog(CATALOG, 'firstParty')
  assert.ok(catalog)
  assert.deepEqual(
    catalog.models.map((m) => [m.id, m.label, m.model, m.latest, m.more]),
    [
      ['opus', 'Opus 5.5', 'claude-opus-5-5', 'Opus', undefined],
      ['fable', 'Fable 5.2', 'claude-fable-5-2', 'Fable', undefined],
      ['sonnet', 'Sonnet 5.5', 'claude-sonnet-5-5', 'Sonnet', undefined],
      ['haiku', 'Haiku 5.5', 'claude-haiku-5-5', 'Haiku', undefined],
      ['claude-sonnet-5-4', 'Sonnet 5.4', undefined, undefined, true],
      ['claude-opus-4-6', 'Opus 4.6', undefined, undefined, true],
    ],
  )
  assert.equal(catalog.accountModel, 'claude-opus-5-5')
  assert.deepEqual(effortChoices('claude', findModel(catalog.models, 'claude-opus-4-6')), ['low', 'medium', 'high', 'max'])
  assert.equal(parseClaudeModelCatalog('not json'), null)
  assert.equal(parseClaudeModelCatalog('{"catalog":{}}'), null)
})

test('a provider can point an alias at another model', () => {
  const catalog = parseClaudeModelCatalog(CATALOG, 'foundry')!
  const opus = catalog.models.find((m) => m.id === 'opus')!
  assert.equal(opus.label, 'Opus 4.6')
  assert.equal(opus.model, 'claude-opus-4-6')
  // Fable's model for the gateway is not in this catalog: the alias stays, named by its model ID.
  assert.equal(parseClaudeModelCatalog(CATALOG, 'gateway')!.models.find((m) => m.id === 'fable')!.label, 'claude-fable-5')
})

test('a model is found by its alias or by the model the alias points to', () => {
  const { models } = parseClaudeModelCatalog(CATALOG)!
  assert.equal(findModel(models, 'opus')?.label, 'Opus 5.5')
  assert.equal(findModel(models, 'claude-opus-5-5')?.id, 'opus')
  assert.equal(findModel(models, 'claude-opus-4-6')?.label, 'Opus 4.6')
  assert.equal(findModel(models, 'opus[1m]'), undefined)
  assert.equal(findModel(models, undefined), undefined)
})

test('the organization and provider come from claude auth status', () => {
  const out = 'some banner\n{"loggedIn":true,"apiProvider":"firstParty","orgId":"0a1b2c3d-0000-4000-8000-000000000000"}'
  assert.deepEqual(parseClaudeAuth(out), { orgId: '0a1b2c3d-0000-4000-8000-000000000000', apiProvider: 'firstParty' })
  assert.deepEqual(parseClaudeAuth('{"orgId":"../../etc"}'), {})
  assert.deepEqual(parseClaudeAuth('Not logged in'), {})
})

test('Claude Code’s defaults: the account’s model and each model’s own effort when nothing is set', () => {
  const { models, accountModel } = parseClaudeModelCatalog(CATALOG)!
  const d = claudeDefaults({ env: {}, settings: [], accountModel, models })
  assert.deepEqual(d, { model: 'claude-opus-5-5' })
  assert.equal(findModel(models, d.model)?.label, 'Opus 5.5')
  assert.deepEqual(defaultEffort(findModel(models, d.model), d), { effort: 'medium', from: 'model' })
  assert.deepEqual(defaultEffort(findModel(models, 'claude-opus-4-6'), d), { effort: 'high', from: 'model' })
})

test('Claude Code’s defaults follow its settings files and environment, in its order', () => {
  const { models, accountModel } = parseClaudeModelCatalog(CATALOG)!
  const user = { model: 'sonnet', effortLevel: 'high', modelSettings: { 'claude-opus-5-5': { effortLevel: 'low' } }, permissions: { defaultMode: 'acceptEdits' } }
  const project = { model: 'fable', permissions: { defaultMode: 'plan' } }
  // Managed and local settings first, user settings last.
  let d = claudeDefaults({ env: {}, settings: [undefined, project, user], accountModel, models })
  assert.equal(d.model, 'fable')
  assert.equal(d.permission, 'plan')
  assert.equal(d.efforts?.['claude-opus-5-5'], 'low', 'a model’s own setting wins over the top-level one')
  assert.equal(d.efforts?.['claude-opus-4-6'], 'high', 'the top-level one covers older models without their own')
  // In the user settings file, the top-level one does not count for Opus 5.5, Sonnet 5.5, Haiku 5.5,
  // Fable 5.2 and newer models: they start at their own default.
  for (const id of ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2']) assert.equal(d.efforts?.[id], undefined, id)
  assert.deepEqual(defaultEffort(findModel(models, 'sonnet'), d), { effort: 'medium', from: 'model' })

  // In project, local and managed settings, it counts for every model.
  d = claudeDefaults({ env: {}, settings: [undefined, { effortLevel: 'high' }, {}], accountModel, models })
  assert.equal(d.efforts?.['claude-opus-5-5'], 'high')
  assert.equal(d.efforts?.['claude-fable-5-2'], 'high')
  assert.deepEqual(defaultEffort(findModel(models, 'sonnet'), d), { effort: 'high', from: 'settings' })

  // Each model's level comes from the first file that sets one for it: managed settings outrank a
  // level saved in the user settings; within a file, the model's own entry wins.
  const saved = { modelSettings: { 'claude-opus-5-5': { effortLevel: 'xhigh' } } }
  d = claudeDefaults({ env: {}, settings: [{ effortLevel: 'low' }, undefined, saved], accountModel, models })
  assert.equal(d.efforts?.['claude-opus-5-5'], 'low')
  d = claudeDefaults({ env: {}, settings: [undefined, { effortLevel: 'low', modelSettings: { 'claude-opus-5-5': { effortLevel: 'high' } } }, saved], accountModel, models })
  assert.equal(d.efforts?.['claude-opus-5-5'], 'high')
  assert.equal(d.efforts?.['claude-sonnet-5-5'], 'low')

  // The environment wins over the settings; ANTHROPIC_DEFAULT_MODEL only fills in.
  d = claudeDefaults({ env: { ANTHROPIC_MODEL: 'haiku', CLAUDE_CODE_EFFORT_LEVEL: 'xhigh' }, settings: [user], accountModel, models })
  assert.equal(d.model, 'haiku')
  assert.equal(d.efforts?.['claude-opus-5-5'], 'xhigh')
  assert.equal(d.efforts?.['claude-opus-4-6'], 'high', 'a level the model does not take runs as the highest one below it')
  assert.equal(claudeDefaults({ env: { ANTHROPIC_DEFAULT_MODEL: 'sonnet' }, settings: [], accountModel, models }).model, 'sonnet')
  assert.equal(claudeDefaults({ env: { ANTHROPIC_DEFAULT_MODEL: 'haiku' }, settings: [], accountModel, models }).model, 'claude-opus-5-5')
  assert.equal(claudeDefaults({ env: { ANTHROPIC_DEFAULT_MODEL: 'sonnet' }, settings: [{ model: 'fable' }], accountModel, models }).model, 'fable')
  // "default" in the settings means no choice.
  assert.equal(claudeDefaults({ env: {}, settings: [{ model: 'default' }], accountModel, models }).model, 'claude-opus-5-5')
  // "auto" sends no level, so no setting is claimed.
  assert.equal(claudeDefaults({ env: { CLAUDE_CODE_EFFORT_LEVEL: 'auto' }, settings: [user], accountModel, models }).efforts, undefined)
  // "max" is not accepted in the settings.
  assert.equal(claudeDefaults({ env: {}, settings: [{ effortLevel: 'max' }], accountModel, models }).efforts, undefined)
  // The older name of the asking mode.
  assert.equal(claudeDefaults({ env: {}, settings: [{ permissions: { defaultMode: 'default' } }], models }).permission, 'manual')
})

test('Claude Code 2.1.354: Opus 5.6 and Sonnet 5.6 by their aliases, starting at their own effort', () => {
  // Claude Code's catalog once Opus 5.6 and Sonnet 5.6 came: the aliases point to them, and the 5.5 models stay listed.
  const model = (id: string, name: string, short: string) => ({ id, name, short_name: short, section: 'main', runtime: { effort_levels: LEVELS, default_effort: 'medium' } })
  const text = JSON.stringify({
    version: 2,
    catalog: {
      surface: 'cc',
      config: {
        id: 'cc',
        models: [model('claude-opus-5-6', 'Opus 5.6', 'Opus'), model('claude-opus-5-5', 'Opus 5.5', 'Opus'), model('claude-sonnet-5-6', 'Sonnet 5.6', 'Sonnet'), model('claude-sonnet-5-5', 'Sonnet 5.5', 'Sonnet')],
        provider_alias_targets: { opus: { default: 'claude-opus-5-6' }, sonnet: { default: 'claude-sonnet-5-6' } },
      },
      state: { id: 'cc', model: 'claude-opus-5-6', selection_source: 'user_setting' },
    },
  })
  const { models, accountModel } = parseClaudeModelCatalog(text, 'firstParty')!
  assert.deepEqual(models.map((m) => [m.id, m.label]), [['opus', 'Opus 5.6'], ['sonnet', 'Sonnet 5.6'], ['claude-opus-5-5', 'Opus 5.5'], ['claude-sonnet-5-5', 'Sonnet 5.5']])
  // The 5.5 models are under "Other model": the main list holds each family's newest only.
  assert.deepEqual(models.filter((m) => !m.more).map((m) => m.id), ['opus', 'sonnet'])
  // A level saved for Opus 5.5, and a top-level one in the user settings, do not carry over to 5.6.
  const user = { effortLevel: 'xhigh', modelSettings: { 'claude-opus-5-5': { effortLevel: 'high' } } }
  let d = claudeDefaults({ env: {}, settings: [undefined, user], accountModel, models })
  assert.equal(findModel(models, d.model)?.label, 'Opus 5.6')
  assert.deepEqual(defaultEffort(findModel(models, d.model), d), { effort: 'medium', from: 'model' })
  assert.deepEqual(defaultEffort(findModel(models, 'claude-opus-5-5'), d), { effort: 'high', from: 'settings' })
  assert.deepEqual(defaultEffort(findModel(models, 'sonnet'), d), { effort: 'medium', from: 'model' })
  // A level saved for 5.6 is its own.
  d = claudeDefaults({ env: {}, settings: [{ ...user, modelSettings: { 'claude-opus-5-6': { effortLevel: 'low' } } }], accountModel, models })
  assert.deepEqual(defaultEffort(findModel(models, 'opus'), d), { effort: 'low', from: 'settings' })
})

test('which models fast mode works for comes from the catalog, when it says', () => {
  const fast_mode = { type: 'toggle', name: 'Fast mode', options: [{ id: 'fast' }, { id: 'off' }] }
  const catalog = (models: object[]) => JSON.stringify({ catalog: { config: { models, provider_alias_targets: { opus: { default: 'claude-opus-5-6' } } } } })
  const text = catalog([{ id: 'claude-opus-5-6', name: 'Opus 5.6' }, { id: 'claude-opus-5-5', name: 'Opus 5.5', fast_mode }])
  const ignored = (json: string, provider?: string) => {
    const { models } = parseClaudeModelCatalog(json, provider)!
    return ['opus', 'claude-opus-5-5', 'opus[1m]'].map((id) => ignoresFastMode(findModel(models, id)))
  }
  assert.deepEqual(ignored(text, 'firstParty'), [true, false, false])
  // Another provider can run Opus 5.6 fast, and an older catalog has no such entry: nothing is claimed.
  assert.deepEqual(ignored(text, 'vertex'), [false, false, false])
  assert.deepEqual(ignored(text), [false, false, false])
  assert.deepEqual(ignored(catalog([{ id: 'claude-opus-5-6' }, { id: 'claude-opus-5-5' }]), 'firstParty'), [false, false, false])
})

test('which models a top-level effortLevel in the user settings no longer counts for', () => {
  const ids = ['claude-opus-5', 'claude-opus-5-5', 'claude-opus-5-10', 'claude-opus-6', 'claude-sonnet-5', 'claude-sonnet-5-6', 'claude-haiku-4-5-20251001', 'claude-haiku-5-5', 'claude-fable-5-1', 'claude-fable-5-2', 'claude-sage-1', 'custom-model']
  const d = claudeDefaults({ env: {}, settings: [{ effortLevel: 'high' }], models: ids.map((id) => ({ id, label: id })) })
  assert.deepEqual(Object.keys(d.efforts ?? {}), ['claude-opus-5', 'claude-sonnet-5', 'claude-haiku-4-5-20251001', 'claude-fable-5-1', 'custom-model'])
})

test('Codex’s defaults come from config.toml, or the active profile', () => {
  const config = [
    '# my settings',
    'model = "gpt-test"',
    "model_reasoning_effort = 'high'  # thorough",
    '',
    '[profiles.fast]',
    'model = "gpt-test-mini"',
    'model_reasoning_effort = "low"',
    '',
    '[mcp_servers.docs]',
    'model = "not-this-one"',
  ].join('\n')
  assert.deepEqual(codexDefaults(config), { model: 'gpt-test', efforts: { '*': 'high' } })
  assert.deepEqual(codexDefaults(`profile = "fast"\n${config}`), { model: 'gpt-test-mini', efforts: { '*': 'low' } })
  assert.deepEqual(defaultEffort({ id: 'gpt-test', label: 'GPT Test', defaultEffort: 'medium' }, codexDefaults(config)), { effort: 'high', from: 'settings' })
  assert.deepEqual(codexDefaults(''), {})
})

test('Codex’s permission mode comes from its sandbox and approval policy, when they are one of its presets', () => {
  const mode = (text: string) => codexDefaults(text).permission
  assert.equal(mode('sandbox_mode = "danger-full-access"\napproval_policy = "never"'), 'full-access')
  assert.equal(mode('sandbox_mode = "workspace-write"\napproval_policy = "on-request"\napprovals_reviewer = "user"'), 'workspace-write')
  // Codex reviews the requests itself, or may (no reviewer named): not the preset that asks.
  assert.equal(mode('sandbox_mode = "workspace-write"\napproval_policy = "on-request"'), undefined)
  assert.equal(mode('sandbox_mode = "workspace-write"\napproval_policy = "on-request"\napprovals_reviewer = "auto_review"'), undefined)
  assert.equal(mode('sandbox_mode = "read-only"'), 'read-only')
  assert.equal(mode('profile = "yolo"\nsandbox_mode = "read-only"\n[profiles.yolo]\nsandbox_mode = "danger-full-access"\napproval_policy = "never"'), 'full-access')
  // Not one of them (or not all of it set): no mode is claimed.
  assert.equal(mode('sandbox_mode = "danger-full-access"'), undefined)
  assert.equal(mode('sandbox_mode = "workspace-write"\napproval_policy = "never"'), undefined)
  assert.equal(mode('approval_policy = "never"'), undefined)
})

test('Codex’s settings are read under the table TOML puts them in', () => {
  const mode = (text: string) => codexDefaults(text).permission
  const work = 'profile = "work"\n[profiles.work]\nsandbox_mode = "workspace-write"\napproval_policy = "on-request"\napprovals_reviewer = "user"\n'
  // A profile not chosen changes nothing, a comment after its name or not.
  assert.equal(mode(`${work}[profiles.notes]\nsandbox_mode = "read-only"\n`), 'workspace-write')
  assert.equal(mode(`${work}[profiles.notes] # for reading only\nsandbox_mode = "read-only"\n`), 'workspace-write')
  assert.equal(mode('profile = "work"\n[profiles.work] # mine\nsandbox_mode = "danger-full-access"\napproval_policy = "never"\n'), 'full-access')
  // Nor does an array of tables after it, nor a name written with spaces and quotes.
  assert.equal(mode(`${work}[[skills]] # one\nsandbox_mode = "read-only"\n`), 'workspace-write')
  assert.equal(mode('profile = "work"\n[ profiles . "work" ]\nsandbox_mode = "read-only"\n'), 'read-only')
  // A dotted key is under the table it names.
  assert.equal(mode('profile = "work"\nprofiles.work.sandbox_mode = "danger-full-access"\nprofiles.work.approval_policy = "never"\n'), 'full-access')
  assert.equal(mode('profile = "work"\n[profiles]\nwork.sandbox_mode = "read-only"\nnotes.sandbox_mode = "danger-full-access"\n'), 'read-only')
  // What is inside a multi-line string is not settings.
  assert.equal(mode(`developer_instructions = """\n[profiles.work]\nsandbox_mode = "read-only"\n"""\n${work}`), 'workspace-write')
  assert.equal(mode(`${work}[notes]\ntext = '''\n[profiles.work]\nsandbox_mode = 'danger-full-access'\n'''\n`), 'workspace-write')
  // Set in a way not read here: no mode is claimed, rather than a looser one.
  assert.equal(mode('profile = "work"\nsandbox_mode = "danger-full-access"\napproval_policy = "never"\n[profiles]\nwork = { sandbox_mode = "read-only" }\n'), undefined)
  assert.equal(mode('sandbox_mode = "danger-full-access"\napproval_policy = { granular = { sandbox_approval = true } }\n'), undefined)
  // The model and effort are read as before.
  assert.deepEqual(codexDefaults('profile = "fast" # quick\n[profiles.fast] # the quick one\nmodel = "gpt-mini"\n'), { model: 'gpt-mini' })
})

test('Claude Code’s permission mode comes from the settings file that wins', () => {
  assert.equal(claudeDefaultPermission([{}, { permissions: { defaultMode: 'plan' } }, { permissions: { defaultMode: 'bypassPermissions' } }]), 'plan')
  assert.equal(claudeDefaultPermission([undefined, { permissions: { allow: [] } }, { permissions: { defaultMode: 'default' } }]), 'manual')
  assert.equal(claudeDefaultPermission([{ permissions: { defaultMode: 'not valid!' } }, { permissions: { defaultMode: 'plan' } }]), undefined)
  assert.equal(claudeDefaultPermission([]), undefined)
})

test('Grok Build’s default model comes from grok models', () => {
  assert.deepEqual(grokDefaults('You are logged in with grok.com.\n\nDefault model: grok-test\n\nAvailable models:\n  * grok-test (default)'), { model: 'grok-test' })
  assert.deepEqual(grokDefaults('Not logged in'), {})
})

test('a running model is matched to its row, whatever the size of its window', () => {
  const list = [{ id: 'opus', label: 'Opus 5.6', model: 'claude-opus-5-6' }, { id: 'sonnet', label: 'Sonnet 5.6', model: 'claude-sonnet-5-6' }]
  assert.equal(findRunningModel(list, 'claude-sonnet-5-6')?.id, 'sonnet')
  assert.equal(findRunningModel(list, 'claude-opus-5-6[1m]')?.id, 'opus')
  assert.equal(findRunningModel(list, 'another'), undefined)
  assert.equal(sameModel(list, 'opus[1m]', 'claude-opus-5-6'), true)
  assert.equal(sameModel(list, 'opus', 'claude-sonnet-5-6'), false)
  assert.equal(sameModel(list, 'another', 'another[1m]'), true)
})

test('A model no list names goes by the name its ID spells', () => {
  assert.equal(modelNameFromId('claude-opus-5-6'), 'Opus 5.6')
  assert.equal(modelNameFromId('claude-opus-5-6[1m]'), 'Opus 5.6 (1M context)')
  assert.equal(modelNameFromId('claude-haiku-4-5-20251001'), 'Haiku 4.5')
  assert.equal(modelNameFromId('claude-sonnet-5'), 'Sonnet 5')
  assert.equal(modelNameFromId('claude-sonnet-4-20250514'), 'Sonnet 4')
  assert.equal(modelNameFromId('gpt-6.2-sol'), 'GPT-6.2-Sol')
  assert.equal(modelNameFromId('gpt-6'), 'GPT-6')
  // Of a form it does not know: as it is.
  for (const id of ['opus', 'opus[1m]', 'claude-stand-in', 'us.anthropic.claude-opus-5-6-v1:0', 'openai/gpt-6', 'gpt-test-2', 'grok-5', 'claude-opus-5-6[long]']) assert.equal(modelNameFromId(id), id)
})

test('Default names the default model where a conversation would stay on another', () => {
  // On the default already, or no conversation yet: nothing to ask for.
  assert.equal(defaultToAskFor({ conversation: true, runsDefault: true, byDefault: 'opus' }), undefined)
  assert.equal(defaultToAskFor({ conversation: false, chosen: 'sonnet', runsDefault: false, byDefault: 'opus' }), undefined)
  // Switched inside the agent, or chosen here before.
  assert.equal(defaultToAskFor({ conversation: true, runsDefault: false, byDefault: 'opus' }), 'opus')
  assert.equal(defaultToAskFor({ conversation: true, chosen: 'sonnet', runsDefault: false, byDefault: 'opus' }), 'opus')
})
