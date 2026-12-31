import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { idleImports, loadAsBuilt } from './mainImports.ts'

const ids = ['hidden', 'shown', 'queued', 'asked', 'active', 'chat', 'typed', 'blank', 'again']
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
const { askUnsentWords, runStatus } = await import('./main/finishedRuns.ts')
const { archiveBlock } = await import('./main/sessionArchive.ts')

test('a finished terminal run left in the host sleeps without opening it first', async () => {
  const first = ids.slice(0, 6)
  for (const id of first) runStatus(id, 'waiting')
  runStatus('active', 'working')
  await wait(80)
  for (const id of first) runStatus(id, 'exited')
  assert.equal(archiveBlock('hidden'), 'pending', 'archive still requires taking it up')
  assert.deepEqual(stopped, ['hidden'])
})

const until = async (done: () => boolean): Promise<boolean> => {
  for (let i = 0; i < 300 && !done(); i++) await wait(10)
  return done()
}

test('a finished run with words typed and not sent in its terminal runs on until they are gone', async () => {
  stopped.length = 0
  let there: 'words' | 'none' = 'words'
  let asked = 0
  askUnsentWords(async () => (asked++, there))
  runStatus('typed', 'waiting')
  assert.ok(await until(() => asked >= 3), 'it is looked at again')
  assert.equal(stopped.length, 0)
  there = 'none'
  assert.ok(await until(() => stopped.length > 0))
  assert.deepEqual(stopped, ['typed'])
})

test('a terminal that cannot be seen is looked at a few times, not for ever', async () => {
  stopped.length = 0
  let asked = 0
  askUnsentWords(async () => {
    if (++asked === 2) throw new Error('its window went')
    return 'unknown'
  })
  runStatus('blank', 'waiting')
  assert.ok(await until(() => stopped.length > 0))
  assert.equal(asked, 6)
})

test('a run at work again while its window is asked is not stopped', async () => {
  stopped.length = 0
  let answer: (there: 'none') => void = () => {}
  let asked = false
  askUnsentWords(() => new Promise((done) => ((asked = true), (answer = done))))
  runStatus('again', 'waiting')
  assert.ok(await until(() => asked))
  runStatus('again', 'working')
  answer('none')
  await wait(80)
  assert.equal(stopped.length, 0)
})
