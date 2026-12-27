// What a new Codex chat is opened with when no permission was chosen, in a folder the person trusts.
// The chat's code (main/codexAppServerSessions.ts) is the real one; Codex is a stand-in that answers here.

import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt({
  './appState': `export const sessionAccountFolder = () => undefined`,
  './bots': `export const botOfSession = () => undefined`,
  './givenFolders': `export const givenFoldersOf = () => []`,
  './worktrees': `export const sameFolder = (a, b) => a === b`,
})
const codex = await import('./main/codexAppServerSessions.ts')

const { codexSandboxNeeds } = await import('./main/codexSandbox.ts')

const CWD = '/work/app'
const system = Object.getOwnPropertyDescriptor(process, 'platform')!
afterEach(() => void Object.defineProperty(process, 'platform', system))
const on = (platform: NodeJS.Platform) => void Object.defineProperty(process, 'platform', { ...system, value: platform })
const TYPES: Record<string, string> = { 'read-only': 'readOnly', 'workspace-write': 'workspaceWrite', 'danger-full-access': 'dangerFullAccess' }
interface Setup { own?: object; folder?: object; requirements?: object; start?: object; opensAs?: string; readiness?: string; runsOn?: string }

/** What the conversation is asked for with, and what the app is told it began with. */
async function begins({ own = {}, folder, requirements, start = {}, opensAs, readiness, runsOn }: Setup) {
  const asked: { method: string; params: Record<string, unknown> }[] = []
  let info: Record<string, unknown> = {}
  let data: (line: string) => void = () => {}
  const layers = [...(folder ? [{ name: { type: 'project', dotCodexFolder: `${CWD}/.codex` }, config: folder, disabledReason: 'not trusted' }] : []), { name: { type: 'user' }, config: own }]
  const answers: Record<string, (params: Record<string, unknown>) => object> = {
    'config/read': () => ({ config: {}, layers }),
    'configRequirements/read': () => ({ requirements: requirements ?? null }),
    'fs/readDirectory': () => ({ entries: [] }),
    initialize: () => ({ platformFamily: runsOn }),
    'windowsSandbox/readiness': () => ({ status: readiness }),
  }
  const opens = (params: Record<string, unknown>) => ({ thread: { id: 'thread-1', cwd: CWD }, approvalPolicy: params.approvalPolicy ?? 'on-request', approvalsReviewer: 'user', sandbox: { type: TYPES[opensAs ?? String(params.sandbox ?? 'read-only')] } })
  await new Promise<void>((opened, failed) => {
    const terminal = {
      write(line: string) {
        const m = JSON.parse(line)
        if (m.id === undefined || !m.method) return
        asked.push(m)
        const result = /^thread\/(?:start|resume|fork)$/.test(m.method) ? opens(m.params) : answers[m.method]?.(m.params) ?? {}
        queueMicrotask(() => data(JSON.stringify({ id: m.id, result }) + '\n'))
      },
      approvalAnswered() {},
    }
    const page = (channel: string, _id: unknown, said: Record<string, unknown>) => { if (channel === 'agent:info') info = { ...said } }
    data = codex.codexServerStarted('s', terminal as never, page as never, { cwd: CWD, version: '1', ...start } as never, () => opened(), () => {}, (m) => failed(new Error(m)), () => undefined, () => {}, undefined)
  })
  // What is asked once the conversation is open is answered by then too.
  for (let i = 0; i < 20; i++) await null
  const { params } = asked.find((m) => /^thread\/(?:start|resume|fork)$/.test(m.method))!
  return { sandbox: params.sandbox, approvals: params.approvalPolicy, reviewer: params.approvalsReviewer, config: params.config as Record<string, unknown> | undefined, began: info.codexBeganWith, active: info.codexActivePermission, methods: asked.map((m) => m.method) }
}
const TRUSTED = { workspaceIfTrusted: [CWD] }
const ASKS = { sandbox: 'workspace-write', approvals: 'on-request', reviewer: 'user' }
const asks = ({ sandbox, approvals, reviewer }: Awaited<ReturnType<typeof begins>>) => ({ sandbox, approvals, reviewer })
const NONE = { sandbox: undefined, approvals: undefined, reviewer: undefined }

test('it begins as a workspace that asks the person for more', async () => {
  const chat = await begins({ start: TRUSTED })
  assert.deepEqual(asks(chat), ASKS)
  assert.equal(chat.began, 'workspace-write')
  assert.equal(chat.active, 'workspace-write')
})

test('with a record of no trust on any folder Codex may look it up under, it begins as its settings say', async () => {
  const start = { workspaceIfTrusted: [CWD, '/work/other/app'] }
  const chat = await begins({ start, own: { projects: { '/work/other/app': { trust_level: 'untrusted' } } } })
  assert.deepEqual(asks(chat), NONE)
  assert.equal(chat.began, null)
  assert.deepEqual(asks(await begins({ start, own: { projects: { '/work/third': { trust_level: 'untrusted' } } } })), ASKS)
})

test('where those folders are not told, it begins as its settings say', async () => {
  const chat = await begins({ start: { workspaceIfTrusted: null } })
  assert.deepEqual(asks(chat), NONE)
  assert.equal(chat.began, null)
})

test('the model and effort chosen go with it', async () => {
  const chat = await begins({ start: { ...TRUSTED, options: { model: 'some-model', effort: 'low' } } })
  assert.deepEqual(asks(chat), ASKS)
  assert.equal(chat.config?.model_reasoning_effort, 'low')
})

test('settings of the person’s or the folder’s that say what it may do are left to say it', async () => {
  for (const setup of [{ own: { sandbox_mode: 'read-only' } }, { own: { approval_policy: 'untrusted' } }, { own: { projects: { [CWD]: { trust_level: 'untrusted' } } } }]) {
    const chat = await begins({ ...setup, start: TRUSTED })
    assert.deepEqual(asks(chat), NONE, JSON.stringify(setup))
    assert.equal(chat.began, null)
  }
  const chat = await begins({ folder: { sandbox_mode: 'read-only' }, start: { ...TRUSTED, folderTrust: [CWD] } })
  assert.deepEqual(asks(chat), NONE)
  assert.equal(chat.began, null)
})

test('the settings of the folder do not open the network to it', async () => {
  const chat = await begins({ folder: { sandbox_workspace_write: { network_access: true }, mcp_servers: {} }, start: { ...TRUSTED, folderTrust: [CWD] } })
  assert.deepEqual(asks(chat), ASKS)
  assert.deepEqual(chat.config?.sandbox_workspace_write, { network_access: false })
})

test('an administrator’s requirements go before it', async () => {
  const chat = await begins({ requirements: { allowedSandboxModes: ['read-only'] }, start: TRUSTED })
  assert.deepEqual(asks(chat), NONE)
  assert.equal(chat.began, null)
})

test('opened by Codex as something else, it is not taken for a workspace', async () => {
  const chat = await begins({ opensAs: 'read-only', start: TRUSTED })
  assert.equal(chat.active, 'read-only')
  assert.equal(chat.began, null)
})

test('on Windows with no sandbox set up, it stays a workspace that waits for one', async () => {
  on('win32')
  for (const readiness of ['notConfigured', 'updateRequired']) {
    const chat = await begins({ opensAs: 'read-only', readiness, runsOn: 'windows', start: TRUSTED })
    assert.equal(chat.active, 'read-only')
    assert.equal(chat.began, 'workspace-write')
    assert.deepEqual(codexSandboxNeeds(), { s: { phase: 'asks', serial: 0 } })
  }
  // Chosen by hand, it is not said again that it began as one.
  const chosen = await begins({ opensAs: 'read-only', readiness: 'notConfigured', runsOn: 'windows', start: { options: { permission: 'workspace-write' } } })
  assert.equal(chosen.began, undefined)
  assert.equal(codexSandboxNeeds().s?.phase, 'asks')
})

test('the set-up is not offered where it is not what lacks', async () => {
  on('win32')
  const lacks = { opensAs: 'read-only', readiness: 'notConfigured', runsOn: 'windows', start: TRUSTED }
  for (const setup of [
    { ...lacks, readiness: 'ready' },
    { ...lacks, readiness: undefined },
    { ...lacks, opensAs: undefined },
    // In WSL, and on another machine.
    { ...lacks, runsOn: 'unix' },
    { ...lacks, start: { options: { permission: 'workspace-write' }, far: true } },
    // Reading only, as chosen.
    { ...lacks, start: { options: { permission: 'read-only' } } },
    { ...lacks, start: {} },
  ]) {
    await begins(setup)
    assert.deepEqual(codexSandboxNeeds(), {}, JSON.stringify(setup))
  }
  on('linux')
  const elsewhere = await begins(lacks)
  assert.equal(elsewhere.began, null)
  assert.ok(!elsewhere.methods.includes('windowsSandbox/readiness'))
})

test('nothing is added where it is not asked for', async () => {
  for (const start of [{}, { resume: 'thread-1' }, { fork: 'thread-0' }]) {
    const chat = await begins({ start })
    assert.deepEqual(asks(chat), NONE, JSON.stringify(start))
    assert.equal(chat.began, undefined)
    assert.ok(!chat.methods.includes('configRequirements/read'))
  }
})
