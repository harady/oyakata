// A turn cut short by a restart is asked to go on once, whatever the windows do meanwhile: a page
// loaded again, or a second window, takes up the wait of the one before (src/main/waitedForMachine.ts).
// The pages' own waits and the main process's are as they run, each page with modules of its own; the
// agent, the clock and what draws are stood in for.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { IpcMain } from 'electron'
import type { Session } from '@oyakata/core'
import type { Terminal } from './main/sessionHost.ts'
import { loadAsBuilt } from './mainImports.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-go-on-once-'))
process.env.OYAKATA_TEST_SYSTEM_ROOM = join(dir, 'room.json')
writeFileSync(process.env.OYAKATA_TEST_SYSTEM_ROOM, JSON.stringify({ freeMB: 20_000, totalMB: 32_000, busy: 0.1 }))

const ptys = new Map<string, unknown>()
Object.assign(globalThis, { goOnOnce: { ptys } })

/** Names that do something here, or are more than functions; every other name of a module left out does nothing. */
const MADE: Record<string, string> = {
  app: `{ getPath: () => ${JSON.stringify(dir)} }`,
  ptys: 'globalThis.goOnOnce.ptys',
  statuses: 'new Map()', movingSessions: 'new Set()', unconfirmedCodex: 'new Set()', starting: 'new Map()',
  t: '(text) => text',
  withAttention: '(state) => state',
  streamingReplyOf: '() => ({})',
  waitingFirstMessage: '() => null',
  isHere: '() => true',
  givenFoldersOf: '() => []',
  sameFolder: '(a, b) => a === b',
  leftCodexQueue: '() => ({ messages: [], closed: false, gone: [] })',
}
/** What runs as it is, of what the files below import. */
const REAL = /\/(appState|latestFile|fileInPlace|goOnTurns|waitedForMachine|attention|messagesFrom|sessionKind|codexAppServerSessions|claudeStreamSessions|claudeTasks|claudeInput|codexTasks|codexToolProgress|codexChatWarnings|acpSessions|streamIpc|terminalLifecycle|terminalState|terminalGoOn|terminalStatus|terminalSend|goOnWords|codexStartAgain)(\.ts)?$/
const standIns: Record<string, Set<string>> = {}
for (const file of ['main/appState', 'main/codexTasks', 'main/codexChatWarnings', 'main/claudeInput', 'main/waitedForMachine', 'main/attention', 'main/goOnTurns', 'main/codexAppServerSessions', 'main/claudeStreamSessions', 'main/acpSessions', 'main/ipc/streamIpc',
  'renderer/src/terminalLifecycle', 'renderer/src/terminalSend', 'renderer/src/terminalGoOn', 'renderer/src/terminalStatus', 'renderer/src/terminalState', 'renderer/src/codexStartAgain']) {
  for (const [, names, from] of readFileSync(new URL(`./${file}.ts`, import.meta.url), 'utf8').matchAll(/^(?:import|export) \{([^{}]*)\} from '([^']+)'/gm)) {
    if (from === '@oyakata/core' || from!.startsWith('node:') || REAL.test(from!)) continue
    const all = (standIns[from!] ??= new Set())
    for (const name of names!.split(',').map((n) => n.trim())) if (name && !name.startsWith('type ')) all.add(name.split(' ')[0]!)
  }
}
loadAsBuilt(Object.fromEntries(Object.entries(standIns).map(([from, names]) => [from, [...names].map((name) => `export const ${name} = ${MADE[name] ?? '() => {}'}`).join('\n')])))
// Each page has its own of every module.
registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context)
    const page = context.parentURL?.match(/\?page=\d+$/)?.[0]
    return page && found.url.includes('/renderer/src/') && !found.url.includes('?') ? { ...found, url: found.url + page } : found
  },
})

const realNow = Date.now
const realSetInterval = globalThis.setInterval
const realClearInterval = globalThis.clearInterval
let now = realNow()
Date.now = () => now
/** The waits of the pages open: each looks every second. */
const looks = new Set<() => void>()
globalThis.setInterval = ((fn: () => void, ms: number, ...args: unknown[]) => {
  if (ms !== 1000) return realSetInterval(fn, ms, ...args)
  looks.add(fn)
  return fn
}) as typeof setInterval
globalThis.clearInterval = ((timer: never) => {
  if (!looks.delete(timer)) realClearInterval(timer)
}) as typeof clearInterval

const { keepState, noteGoOnTurn, noteWorking, cutOffNow, noteCutOffWithHost, saveState, waitsToGoOn, workingWriteOnItsWay } = await import('./main/appState.ts')
const { notePrompt, startAttention } = await import('./main/attention.ts')
const { turnToGoOn } = await import('./main/waitedForMachine.ts')
const { codexServerEnded, codexServerStarted } = await import('./main/codexAppServerSessions.ts')
const { streamEnded, streamStarted } = await import('./main/claudeStreamSessions.ts')
const { acpEnded, acpStarted } = await import('./main/acpSessions.ts')
const { registerStreamIpc } = await import('./main/ipc/streamIpc.ts')
startAttention({ looking: () => false, notify() {}, sound() {}, changed() {}, language: () => 'en', continued: (id) => noteGoOnTurn(id, true) })
const handlers = new Map<string, (...args: unknown[]) => unknown>()
registerStreamIpc({ handle: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn), on() {} } as unknown as IpcMain)

after(async () => {
  Date.now = realNow
  globalThis.setInterval = realSetInterval
  globalThis.clearInterval = realClearInterval
  await workingWriteOnItsWay()
  // The state is written a moment after it changed: done now, or it would land in the folder as it goes.
  await saveState()
  rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
})

const settled = async () => {
  for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done))
}
const THREAD = '00000000-0000-4000-8000-000000000000'

type Agent = 'codex' | 'claude' | 'kiro'
/** When something happens, after the pages have looked: at a second, or once the page was given the turn and has not yet handed the request over. */
type When = number | 'given'
/** What happens then. */
type Step =
  | 'loaded again' // the page is gone with its wait, and another takes its place
  | 'second window'
  | 'first closes' // of two windows
  | 'opens' // the agent answers that the conversation is open
  | 'works' // the windows and the main process hear that it is at work
  | 'answers' // Codex answers for the turn it was given
  | 'rests' // its turn is over
  | 'ends' // the agent's process ends before it opened the conversation, and is started again
  | 'cut again' // the session host ends in a turn of the agent's, which is started again
let sessions = 0
let pages = 0

/** The requests to go on the agent was given, in a run with these steps. The app is opened at 0. */
async function asked(agent: Agent, steps: readonly [when: When, ...Step[]][], { cut = 'app', slowTurn = false }: { cut?: 'app' | 'host'; slowTurn?: boolean } = {}): Promise<number> {
  const id = `s${++sessions}`
  const session = { id, title: id, createdAt: 1, lastActiveAt: 5, cwd: dir, vendor: agent, view: 'chat', chatOnly: true, vendorSessionId: THREAD } as unknown as Session
  keepState({ version: 2, sessions: [session], workbenches: [{ id: 'wb', name: 'Main', layout: null }], activeWorkbenchId: 'wb', settings: {} } as never)
  noteCutOffWithHost([id], [])
  // Cut off as the app went away, it is found so in the saved list; with the session host, as above.
  if (cut === 'app') noteGoOnTurn(id, false)
  let given = 0
  let turns = 0
  let handed = 0
  let running = false
  let open: (() => void) | undefined
  let answer: (() => void) | undefined
  let end = () => {}
  const startAgent = () => {
    let hear: (line: string) => void = () => {}
    const say = (message: unknown) => hear(`${JSON.stringify(message)}\n`)
    const terminal = {
      write(line: string) {
        const m = JSON.parse(line) as { id?: number; type?: string; method?: string }
        queueMicrotask(() => {
          if (m.type === 'user') given++
          else if (m.method === 'session/prompt') {
            given++
            say({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } })
          }
          else if (m.method === 'initialize') say({ jsonrpc: '2.0', id: m.id, result: agent === 'codex' ? { userAgent: 'stand-in/0.173.0' } : { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
          else if (m.method === 'thread/resume') open = () => say({ id: m.id, result: { thread: { id: THREAD, cwd: dir }, model: 'plain' } })
          else if (m.method === 'session/load') open = () => say({ jsonrpc: '2.0', id: m.id, result: {} })
          else if (m.method === 'turn/start') {
            const turn = { id: `turn-${++given}`, status: 'inProgress' }
            answer = () => {
              answer = undefined
              say({ id: m.id, result: { turn } })
              say({ method: 'turn/started', params: { threadId: THREAD, turn } })
              // Over at once: whatever waits behind it goes too.
              say({ method: 'turn/completed', params: { threadId: THREAD, turn: { ...turn, status: 'completed', error: null } } })
            }
            if (!slowTurn) answer()
          } else if (m.id !== undefined && m.method) say({ id: m.id, result: {} })
        })
      },
      approvalAnswered() {},
      statusHook() {},
    } as unknown as Terminal
    const fail = (message: string) => assert.fail(message)
    if (agent === 'codex') {
      hear = codexServerStarted(id, terminal, () => {}, { cwd: dir, version: '1', resume: THREAD } as never, () => {}, () => {}, fail, (source) => notePrompt(id, source), () => {})
      end = () => codexServerEnded(id, terminal)
    } else if (agent === 'claude') {
      hear = streamStarted(id, terminal, () => {}, () => {}, THREAD)
      end = () => streamEnded(id, terminal)
    } else {
      hear = acpStarted(id, terminal, { vendor: agent, cwd: dir, version: '1', resume: THREAD }, { onSession() {}, onStatus() {}, onCommands() {}, onInfo() {}, onFailed: fail, onGoOn: (goes) => (goes ? notePrompt(id, 'restart') : noteGoOnTurn(id, true)) })
      end = () => acpEnded(id, terminal)
    }
    ptys.set(id, {})
    running = true
  }
  const api: Record<string, unknown> = {
    workingAtStart: async () => cutOffNow(),
    waitsToGoOn: async () => waitsToGoOn(id),
    goOnTurn: async (_id: string, shown: boolean, since?: number, cutOff?: boolean) => {
      const turn = turnToGoOn(id, shown, since, cutOff)
      if (turn === true) turns++
      return turn
    },
    streamSend: async (...args: unknown[]) => {
      handed++
      return handlers.get('stream:send')!(null, ...args)
    },
    codexStartAgainFirst: async () => null,
    agentEnded: async () => false,
    readAgentInfo: async () => null,
    conversationGone: async () => false,
    adoptable: async () => running,
    spawn: async () => {
      if (!running) startAgent()
      return { ok: true, statusSource: 'hooks' }
    },
  }
  Object.assign(globalThis, { window: { addEventListener() {}, oyakata: new Proxy(api, { get: (o, name: string) => o[name] ?? (() => {}) }) } })

  type Page = { starts(): Promise<void>; says(status: 'running' | 'working' | 'exited'): void }
  const shown: Page[] = []
  const looksOf = new Map<Page, (() => void)[]>()
  const openPage = async () => {
    const page = `?page=${++pages}`
    const load = (name: string) => import(new URL(`./renderer/src/${name}.ts${page}`, import.meta.url).href)
    const { entries, setSessionsSource, setSettingsSource } = await load('terminalState')
    const { start } = await load('terminalLifecycle')
    const { setStatus } = await load('terminalStatus')
    setSessionsSource(() => [session])
    setSettingsSource(() => ({ commands: {}, trustedFolders: [dir] }))
    const entry = { vendor: agent, status: 'running', stream: true, changes: 1 }
    entries.set(id, entry)
    const drawing = { term: { cols: 80, rows: 24 } }
    const one: Page = { starts: () => start(session, entry, drawing), says: (status) => setStatus(id, status) }
    shown.push(one)
    await one.starts()
  }
  const from = now
  let onceGiven = false
  await openPage()
  for (let second = 0; second <= 80; second++) {
    now = from + second * 1000
    for (const look of [...looks]) look()
    await settled()
    const toHand = turns === 1 && !handed && !onceGiven
    if (toHand) onceGiven = true
    for (const step of steps.flatMap(([when, ...what]) => (when === second || (when === 'given' && toHand) ? what : []))) {
      if (step === 'loaded again') {
        looks.clear()
        shown.length = 0
      }
      if (step === 'second window') looksOf.set(shown[0]!, [...looks])
      if (step === 'loaded again' || step === 'second window') await openPage()
      else if (step === 'first closes') for (const look of looksOf.get(shown.shift()!)!) looks.delete(look)
      else if (step === 'rests') {
        for (const page of shown) page.says('running')
        noteWorking(id, 'waiting')
      }
      else if (step === 'opens') open!()
      else if (step === 'answers') answer!()
      else if (step === 'works') {
        for (const page of shown) page.says('working')
        noteWorking(id, 'working')
      } else {
        if (step === 'cut again') {
          for (const page of shown) page.says('working')
          noteWorking(id, 'working')
          noteCutOffWithHost([id], [])
        }
        end()
        ptys.delete(id)
        running = false
        for (const page of shown) page.says('exited')
        noteWorking(id, 'exited')
        shown[0]!.says('running')
        await shown[0]!.starts()
      }
      await settled()
    }
  }
  end()
  looks.clear()
  assert.ok(onceGiven)
  noteWorking(id, 'waiting')
  assert.equal(waitsToGoOn(id), null, 'and it waits no longer')
  // The next one is given its turn at once.
  now += 60_000
  return given
}

for (const agent of ['codex', 'kiro'] as const) {
  test(`${agent}: once, when the conversation opens late`, async () => {
    assert.equal(await asked(agent, [[42, 'opens', 'works']]), 1)
    assert.equal(await asked(agent, [[5, 'loaded again'], [42, 'opens', 'works']]), 1, 'the page loaded again')
    assert.equal(await asked(agent, [[5, 'loaded again'], [42, 'opens', 'works']], { cut: 'host' }), 1, 'cut off with the session host')
    assert.equal(await asked(agent, [[5, 'second window'], [42, 'opens', 'works']]), 1, 'a second window')
    assert.equal(await asked(agent, [['given', 'second window'], [42, 'opens', 'works']]), 1, 'a second window before the request is handed over')
  })
  test(`${agent}: once, when it opens at once`, async () => {
    assert.equal(await asked(agent, [[0, 'opens'], [5, 'loaded again', 'works']]), 1)
    assert.equal(await asked(agent, [[0, 'opens'], [5, 'second window', 'works']]), 1)
    assert.equal(await asked(agent, [[5, 'loaded again', 'opens', 'works']]), 1)
  })
}
test('codex: once, when it is slow to say that the turn began', async () => {
  assert.equal(await asked('codex', [[5, 'loaded again', 'opens'], [42, 'answers', 'works']], { slowTurn: true }), 1)
})
test('claude: once, when it is slow to say that it is at work', async () => {
  assert.equal(await asked('claude', [[5, 'loaded again'], [42, 'works']]), 1)
  assert.equal(await asked('claude', [['given', 'second window'], [42, 'works']]), 1, 'a second window before the request is handed over')
  assert.equal(await asked('claude', [['given', 'second window'], [4, 'works']]), 1)
})
test('once still when the page goes before it hands the request over', async () => {
  for (const agent of ['codex', 'claude', 'kiro'] as const) {
    assert.equal(await asked(agent, [['given', 'loaded again'], [42, ...(agent === 'claude' ? [] : ['opens' as const]), 'works']]), 1, agent)
  }
})
test('a turn cut short later is asked about anew, by a window that had waited for nothing before', async () => {
  for (const agent of ['codex', 'claude', 'kiro'] as const) {
    const opens = agent === 'claude' ? [] : ['opens' as const]
    // The second window hears that the first one asked, and that the agent is at work before it looks again.
    for (const at of [2, 3, 4]) {
      assert.equal(await asked(agent, [[0, ...opens], ['given', 'second window'], [at, 'works'], [10, 'rests', 'first closes'], [40, 'cut again', ...opens], [78, 'works']]), 2, `${agent}, at work at ${at} s`)
    }
  }
})
for (const agent of ['codex', 'kiro'] as const) {
  test(`${agent}: a request lost with the process before the conversation opened is made again`, async () => {
    assert.equal(await asked(agent, [[20, 'ends'], [70, 'opens', 'works']]), 1)
    assert.equal(await asked(agent, [[5, 'second window'], [20, 'ends'], [70, 'opens', 'works']]), 1)
    assert.equal(await asked(agent, [[20, 'ends'], [25, 'loaded again'], [70, 'opens', 'works']]), 1)
  })
}
