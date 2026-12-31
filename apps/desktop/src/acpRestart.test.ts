import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { IpcMain } from 'electron'
import type { Terminal } from './main/sessionHost.ts'
import { idleImports, loadAsBuilt } from './mainImports.ts'

test('only a restart refused because the ACP conversation is new clears the interruption on failure', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-acp-restart-'))
  const { idle, besides } = idleImports(['ipc/streamIpc', 'appState'], ['../acpSessions', '../appState', '../attention', './fileInPlace', './latestFile'])
  loadAsBuilt({
    ...idle,
    electron: `export const app = { getPath: () => ${JSON.stringify(dir)} }, shell = {}`,
    '../mainContext': besides('../mainContext', { movingSessions: 'new Set()', unconfirmedCodex: 'new Set()', ptys: 'new Set(["fresh", "broken"])' }),
    '../sessionKind': besides('../sessionKind', { chatKind: '() => "acp"' }),
  })
  const { noteCutOffWithHost, noteGoOnTurn, hasUnfinishedWork, workingWriteOnItsWay } = await import('./main/appState.ts')
  const { acpStarted, acpEnded } = await import('./main/acpSessions.ts')
  const { registerStreamIpc } = await import('./main/ipc/streamIpc.ts')
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  registerStreamIpc({ handle: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn), on() {} } as unknown as IpcMain)
  const restart = (id: string) => handlers.get('stream:send')!(null, id, 'Go on.', [], 'restart')
  t.after(async () => {
    await workingWriteOnItsWay()
    rmSync(dir, { recursive: true, force: true })
  })
  noteCutOffWithHost(['fresh', 'gone', 'broken'], [])
  for (const id of ['fresh', 'gone', 'broken']) noteGoOnTurn(id, false)
  assert.equal(restart('gone'), false)
  assert.equal(hasUnfinishedWork('gone'), true)

  for (const id of ['fresh', 'broken']) {
    const loads = id === 'broken'
    const sent: { id: number; method: string }[] = []
    const terminal = {
      write(line: string) {
        const message = JSON.parse(line)
        if (loads && message.method === 'session/prompt') throw new Error('Pipe closed')
        sent.push(message)
      },
    } as unknown as Terminal
    const feed = acpStarted(id, terminal, { vendor: 'kiro', cwd: dir, version: '1', resume: 'old' }, {
      onSession() {}, onStatus() {}, onCommands() {}, onInfo() {}, onFailed: (message) => assert.fail(message),
    })
    try {
      const reply = (result: unknown) => feed(JSON.stringify({ jsonrpc: '2.0', id: sent.at(-1)!.id, result }) + '\n')
      reply({ protocolVersion: 1, agentCapabilities: { loadSession: loads } })
      assert.equal(sent.at(-1)!.method, loads ? 'session/load' : 'session/new')
      reply(loads ? {} : { sessionId: 'new' })
      assert.ok(hasUnfinishedWork(id))
      if (loads) assert.throws(() => restart(id), /Pipe closed/)
      else assert.equal(restart(id), false)
      assert.equal(sent.some((m) => m.method === 'session/prompt'), false)
      assert.equal(hasUnfinishedWork(id), loads)
    } finally {
      acpEnded(id, terminal)
    }
  }
  await workingWriteOnItsWay()
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'working-sessions.json'), 'utf8')), [{ waits: 'gone' }, { waits: 'broken' }])
})
