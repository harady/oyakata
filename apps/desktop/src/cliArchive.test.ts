import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AppState, SessionStatus, WindowCliRequest } from '@oyakata/core'
import { idleImports, loadAsBuilt } from './mainImports.ts'

const { idle } = idleImports(['cli'], ['../shared/worktreeWaits', './pathChecks', './changes', './folderLaunch'])
loadAsBuilt({ ...idle, electron: "export const app = { getVersion: () => '0', getPath: () => '' }", './telemetry': 'export const countUsage = () => {}' })
const { handleCli, cliAnswered } = await import('./main/cli.ts')
const { sessionsCommand, startSessionMail } = await import('./main/sessionMail.ts')

test('archive passes only the checked child ID to the window, and only while finished', async () => {
  const state: AppState = {
    version: 2, workbenches: [], activeWorkbenchId: '',
    sessions: [
      { id: 's_lead', title: 'New name', vendor: 'codex', cwd: '/project', createdAt: 1 },
      { id: 's_other', title: 'Lead', vendor: 'codex', cwd: '/project', createdAt: 2 },
      { id: 's_worker', title: 'Worker', vendor: 'codex', cwd: '/project', createdAt: 3, startedBy: 'Lead', startedById: 's_lead' },
    ],
  }
  let status: SessionStatus | undefined = 'waiting'
  let block: 'asking' | 'pending' | 'stopped' | null = null
  let background = false
  startSessionMail({
    state: () => state, type: async () => false, delegated: () => {}, agentEnded: () => false,
    status: () => status, archiveBlock: () => block, subagentsRunning: () => background,
  }, '')
  const sent: WindowCliRequest[] = []
  const archive = (caller = 's_lead', name = 'Worker', session = caller) =>
    handleCli({ session, args: ['session', 'archive', name] }, caller, () => true, (id, from, request) => {
      assert.equal(from, 's_lead')
      sent.push(request)
      cliAnswered(id, { ok: true, message: 'Archived' })
      return true
    }, undefined, undefined, sessionsCommand)
  assert.equal((await archive('s_other', 'Worker', 's_lead')).ok, false)
  assert.equal((await archive('s_other')).ok, false)
  assert.equal((await archive('s_lead', 's_lead')).ok, false)
  status = 'working'
  assert.equal((await archive()).ok, false)
  status = 'waiting'
  block = 'asking'
  assert.match((await archive()).message, /waiting for an answer/)
  block = 'pending'
  assert.equal((await archive()).ok, false)
  block = null
  background = true
  assert.equal((await archive()).ok, false)
  background = false
  assert.deepEqual(sent, [])
  assert.equal((await archive()).ok, true)
  assert.deepEqual(sent, [{ kind: 'archive-started', target: 's_worker' }])
  status = undefined
  block = 'stopped'
  assert.equal((await archive()).ok, false, 'no conversation yet')
  state.sessions[2]!.vendorSessionId = 'thread'
  block = null
  assert.equal((await archive()).ok, false, 'the host has not confirmed it stopped')
  block = 'stopped'
  assert.equal((await archive()).ok, true)
  assert.deepEqual(sent.at(-1), { kind: 'archive-started', target: 's_worker', stoppedConversation: 'thread' })
})
