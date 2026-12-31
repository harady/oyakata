import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { idleImports, loadAsBuilt } from './mainImports.ts'

const ids = ['hidden', 'shown', 'queued', 'asked', 'active', 'chat']
const sessions = ids.map((id, i) => ({
  id, title: id, createdAt: 1, cwd: process.cwd(), vendor: 'codex', scheduledTask: 'daily',
  vendorSessionId: '00000000-0000-4000-8000-00000000000' + i,
  ...(id === 'chat' ? { chatOnly: true, view: 'chat' } : {}),
}))
const state = {
  version: 2, activeWorkbenchId: 'work', sessions,
  workbenches: [{ id: 'work', name: 'Work', layout: { id: 'pane', kind: 'pane', sessionId: 'shown', tabs: ['shown'] } }],
}
const stopped: string[] = []
Object.assign(globalThis, { stoppedRuns: stopped })
const { idle, besides } = idleImports(['finishedRuns', 'sessionArchive'], ['./sessionArchive'])
loadAsBuilt({
  ...idle,
  './appState': besides('./appState', {
    appState: `() => (${JSON.stringify(state)})`, sessionById: 'id => appState().sessions.find(s => s.id === id)',
  }),
  './mainContext': besides('./mainContext', {
    openWindows: '() => []', terminalWindows: 'new Map()', movingSessions: 'new Set()', starting: 'new Set()',
    unconfirmedCodex: 'new Set()', waitingForTrust: 'new Set()',
    statuses: `new Map(${JSON.stringify(ids)}.map(id => [id, { status: "waiting", source: "hooks" }]))`,
  }),
  './sessionHost': besides('./sessionHost', { foundTerminal: '() => ({ agentEnded: false })' }),
  './sessionRuntime': besides('./sessionRuntime', { runsHere: '() => true', killSession: 'id => stoppedRuns.push(id)' }),
  './viewers': besides('./viewers', { phoneChats: 'new Map()' }),
  './subagentsSeen': besides('./subagentsSeen', { watchedSubagents: 'new Map()' }),
  './approvals': besides('./approvals', { pendingApprovals: '() => [{ sessionId: "asked" }]' }),
  './agentBrowser': besides('./agentBrowser', { pendingBrowserAccess: '() => []' }),
  './secrets': besides('./secrets', { pendingSecrets: '() => []' }),
  './scheduleHere': besides('./scheduleHere', { openScheduleAsks: '() => []' }),
  './queuedMessages': besides('./queuedMessages', { hasQueuedMessages: 'id => id === "queued"' }),
  './claudeStreamSessions': besides('./claudeStreamSessions', { streamTasks: '() => []' }),
  './codexAppServerSessions': besides('./codexAppServerSessions', { codexTasks: '() => []' }),
})
process.env.OYAKATA_FINISHED_RUN_MS = '25'
const { runStatus } = await import('./main/finishedRuns.ts')
const { archiveBlock } = await import('./main/sessionArchive.ts')

test('a finished terminal run left in the host sleeps without opening it first', async () => {
  for (const id of ids) runStatus(id, 'waiting')
  runStatus('active', 'working')
  await wait(80)
  for (const id of ids) runStatus(id, 'exited')
  assert.equal(archiveBlock('hidden'), 'pending', 'archive still requires taking it up')
  assert.deepEqual(stopped, ['hidden'])
})
