import { test } from 'node:test'
import assert from 'node:assert/strict'
import { idleImports, loadAsBuilt } from './mainImports.ts'
import { archiveReply } from './renderer/src/archiveWorktree.ts'

const { idle, besides } = idleImports(['sessionArchive'], [])
loadAsBuilt({
  ...idle,
  './mainContext': besides('./mainContext', { movingSessions: 'new Set()', starting: 'new Set(["starting"])', waitingForTrust: 'new Set()', unconfirmedCodex: 'new Set()' }),
  './approvals': besides('./approvals', { pendingApprovals: '() => [{ sessionId: "asking" }]' }),
  './agentBrowser': besides('./agentBrowser', { pendingBrowserAccess: '() => []' }),
  './scheduleHere': besides('./scheduleHere', { openScheduleAsks: '() => []' }),
  './secrets': besides('./secrets', { pendingSecrets: '() => []' }),
  './appState': besides('./appState', { hasUnfinishedWork: 'id => id === "interrupted"', runsElsewhere: 'id => id === "remote"' }),
  './sessionRuntime': besides('./sessionRuntime', { runsHere: 'id => id === "open"' }),
  './sessionHost': besides('./sessionHost', { foundTerminal: 'id => id === "unclaimed"', hostConfirmsStopped: 'id => id !== "unknown"' }),
  './queuedMessages': besides('./queuedMessages', { hasQueuedMessages: 'id => id === "queued"' }),
  './claudeStreamSessions': besides('./claudeStreamSessions', { streamTasks: 'id => [{status: id === "stream" ? "running" : "completed"}]' }),
  './codexAppServerSessions': besides('./codexAppServerSessions', { codexTasks: 'id => id === "command" ? [{status: "running"}] : []' }),
  './acpSessions': besides('./acpSessions', { isAcpSession: 'id => id === "setting"', acpAtRest: '() => false' }),
})
const { archiveBlock } = await import('./main/sessionArchive.ts')

test('background work, unanswered requests and messages survive an archive attempt', () => {
  assert.equal(archiveBlock('asking'), 'asking')
  for (const id of ['stream', 'command', 'setting', 'queued', 'interrupted', 'starting', 'unclaimed']) {
    assert.equal(archiveBlock(id), 'pending', id)
  }
})

test('only the local host can confirm an unopened session has stopped', () => {
  for (const id of ['remote', 'open', 'unknown']) assert.equal(archiveBlock(id), null, id)
  assert.equal(archiveBlock('finished'), 'stopped')
})

test('the archive reply reports changes in any worktree and never waits indefinitely for Git', async () => {
  const tree = { root: '/project', path: '/worker', branch: 'topic', others: [{ root: '/docs', path: '/notes', branch: 'topic' }] }
  const worker = { title: 'Worker', worktree: tree }
  assert.equal(await archiveReply(worker, async (root) => root === '/docs'), 'Archived "Worker". Its worktree has uncommitted changes. The files were kept.')
  assert.match(await archiveReply(worker, (root) => root === '/docs' ? Promise.resolve(true) : new Promise(() => {}), 5), /uncommitted changes/)
  assert.equal(await archiveReply(worker, async () => false), 'Archived "Worker"')
  assert.equal(await archiveReply(worker, () => new Promise(() => {}), 5), 'Archived "Worker"')
})
