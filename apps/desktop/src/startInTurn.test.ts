import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { AppSettings, Session } from '@oyakata/core'
import { idleImports, loadAsBuilt } from './mainImports.ts'

const { idle, besides } = idleImports(['../renderer/src/terminalLifecycle'], ['./terminalState', './terminalGoOn', './terminalStatus'])
loadAsBuilt({
  ...idle,
  '@xterm/xterm': 'export class Terminal {}',
  './terminalDrawing': besides('./terminalDrawing', { makeDrawing: '() => ({ term: {}, host: { parentElement: {} } })' }),
  './firstMessages': besides('./firstMessages', { waitingFirstMessage: '() => null' }),
})
const { startAgainAfterHostRestart, dispose } = await import('./renderer/src/terminalLifecycle.ts')
const { setSessionsSource, setSettingsSource } = await import('./renderer/src/terminalState.ts')

test('resume all skips sessions put to sleep or archived while waiting for their turn', async () => {
  const ids = ['waiting', 'asleep', 'archived', 'awake']
  const sessions: Session[] = ids.map((id) => ({
    id, title: id, vendor: 'codex', cwd: process.cwd(), createdAt: 1, chatOnly: true, view: 'chat',
  }))
  setSessionsSource(() => sessions)
  setSettingsSource(() => ({ commands: {}, trustedFolders: [process.cwd()] } as AppSettings))
  const started: string[] = []
  const api = {
    hostSlow: async () => false, reconnecting: async () => ({}), agentStatuses: async () => [],
    quietSessions: async () => [], workingAtStart: async () => [], adoptable: async () => false,
    startTurn: async (id: string) => {
      if (id === 'waiting') {
        dispose('waiting')
        dispose('asleep')
        sessions[2] = { ...sessions[2]!, archived: true }
      }
      return true
    },
    spawn: async ({ sessionId }: { sessionId: string }) => {
      started.push(sessionId)
      return { ok: true, statusSource: 'hooks' }
    },
  }
  Object.assign(globalThis, { window: { addEventListener() {}, oyakata: new Proxy(api, { get: (a, k) => Reflect.get(a, k) ?? (() => {}) }) } })
  startAgainAfterHostRestart(ids, [], [])
  for (let i = 0; i < 100 && !started.includes('awake'); i++) await wait(20)
  assert.deepEqual(started, ['awake'])
})
