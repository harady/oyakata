// What the app says goes on, as an update is about to be taken with no window open (src/main/updateAloneHere.ts):
// what needs another machine or an installed app, and so is not in e2e/update-alone.e2e.mjs. All it asks is stood in for.

import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { idleImports, loadAsBuilt } from './mainImports.ts'
import type { AloneParts } from './main/updateAlone.ts'

const now = {
  parts: null as AloneParts | null,
  cut: {} as Record<string, { machine: string; left?: string }>,
  cloning: false,
  fromThere: false,
  fromPage: false,
  sessions: [] as object[],
  renewal: 3 as number | null,
  asked: [] as unknown[],
}
Object.assign(globalThis, { now })
const { idle, besides } = idleImports(['updateAloneHere'], ['./farConversations'])
const none = '() => []'
loadAsBuilt({
  ...idle,
  electron: "export const app = { isPackaged: true, getPath: () => '', getVersion: () => '1.0.0' }",
  './agentBrowser': besides('./agentBrowser', { pendingBrowserAccess: none }),
  './approvals': besides('./approvals', { pendingApprovals: none }),
  './secrets': besides('./secrets', { pendingSecrets: none }),
  './bots': besides('./bots', { listBots: none }),
  './mobile': besides('./mobile', { mobileDevices: none }),
  './appState': besides('./appState', { appState: `() => ({ version: 2, sessions: now.sessions, workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'wb', settings: {} })`, savedSettings: '() => ({})' }),
  './mainContext': besides('./mainContext', {
    closesToTray: 'true', openWindows: none,
    ...Object.fromEntries(['movingSessions', 'phoneActs', 'ptys', 'starting', 'statuses', 'terminalWindows', 'waitingForTrust', 'endedAgents'].map((name) => [name, 'new Map()'])),
  }),
  './browserDownloads': 'export const browserDownloadsGoing = () => now.fromPage',
  './farDownload': 'export const farDownloadsGoing = () => now.fromThere',
  './ipc/cloneIpc': 'export const cloning = () => now.cloning',
  './machineBack': 'export const reconnectingNow = () => now.cut',
  './sessionHost': 'export const foundTerminalPids = () => []\nexport const sessionsGoOnWith = (renewal, machines) => (now.asked = [renewal, [...machines]], renewal === 2)',
  './updateAlone': `export const ALONE_VAR = 'OYAKATA_UPDATE_ALONE', LOOK_EVERY_MS = 5
export class UpdateAlone { back() { return false } async look(parts) { now.parts = parts } }`,
  './updater': besides('./updater', { updateReady: '() => true', readyUpdate: "() => ({ version: '2.0.0', hostRenewal: now.renewal })" }),
})
const here = await import('./main/updateAloneHere.ts')
here.backFromUpdateAlone([])
here.startUpdateAlone(() => assert.fail('it restarts'))
while (!now.parts) await new Promise((done) => setTimeout(done, 5))
here.stopUpdateAlone()
const { busy, wanted } = now.parts

beforeEach(() => void Object.assign(now, { cut: {}, cloning: false, fromThere: false, fromPage: false, sessions: [], renewal: 2 }))

test('nothing that goes on is in the way of nothing', () => assert.equal(busy(), null))

test('a session being reconnected is waited for; one left to the person is not', () => {
  now.cut = { a: { machine: 'box', left: 'given-up' } }
  assert.equal(busy(), null)
  now.cut = { ...now.cut, b: { machine: 'box' } }
  assert.equal(busy(), 'a session is being reconnected')
})

test('a clone and a download are waited for', () => {
  for (const what of ['cloning', 'fromThere', 'fromPage'] as const) {
    now[what] = true
    assert.equal(busy(), 'a copy is being made', what)
    now[what] = false
    assert.equal(busy(), null)
  }
})

test('the version is asked about with every machine that sessions are on', () => {
  const session = (id: string, cwd: string, more = {}) => ({ id, vendor: 'claude', title: id, createdAt: 1, cwd, ...more })
  now.sessions = [session('a', 'ssh://box/work'), session('b', 'ssh://box/other'), session('c', 'wsl://Ubuntu/home/me'), session('d', process.platform === 'win32' ? 'C:\\work' : '/work'), session('e', 'ssh://old/work', { archived: true })]
  assert.equal(wanted(), true)
  assert.deepEqual(now.asked, [2, ['ssh:box', 'wsl:Ubuntu']])
  now.renewal = 3
  assert.equal(wanted(), false)
})
