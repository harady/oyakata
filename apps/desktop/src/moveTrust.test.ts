// A conversation that goes to another machine (src/main/workLocation.ts): looked at again once its agent
// has stopped, and sent only where the person still trusts the folder. All else is a stand-in.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { WorkLocationResult } from './shared/api.ts'
import { loadAsBuilt } from './mainImports.ts'

const there = { trusted: ['ssh://dev/repo'] as string[], whileStopping: (): void => {}, moved: 0 }
;(globalThis as unknown as { there: typeof there }).there = there
const source = readFileSync(new URL('./main/workLocation.ts', import.meta.url), 'utf8')
const own: Record<string, string> = {
  savedSettings: '() => ({ trustedFolders: there.trusted })',
  sessionById: `(id) => ({ id, vendor: 'claude', view: 'chat', chatOnly: true, cwd: 'C:/work', vendorSessionId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d' })`,
  listBots: '() => []',
  isLocalPath: `(at) => !String(at).includes('://')`,
  claudeInOwnWorktree: 'async () => false',
  streamTasks: '() => []',
  pendingApprovals: '() => []',
  runsHere: '() => false',
  stopSession: 'async () => { there.whileStopping(); return true }',
  TRUST_FIRST: `'trust first'`,
  planThere: `async (session, target) => ({ root: target, revision: 'r', blocked: null, there: {} })`,
  moveThere: `async () => { there.moved++; return { ok: true, cwd: 'ssh://dev/repo' } }`,
}
loadAsBuilt({ electron: `export const app = { getVersion: () => '0', getPath: () => '' }; export const BrowserWindow = {}`, ...Object.fromEntries(
  [...source.matchAll(/^import \{ (.+) \} from '(\.[^']+)'\r?$/gm)]
    .filter(([, , from]) => from !== './mainContext')
    .map(([, names, from]) => [from!, names!.split(', ').filter((name) => !name.startsWith('type ')).map((name) => `export const ${name} = ${own[name] ?? '() => {}'}`).join('\n')]),
) })
const { registerWorkLocationIpc } = await import('./main/workLocation.ts')
const handlers = new Map<string, (...args: unknown[]) => Promise<WorkLocationResult>>()
registerWorkLocationIpc({ handle: (name: string, does: never) => handlers.set(name, does) } as never, {} as never)
const move = () => handlers.get('work-location:change')!(null, 's_1', 'ssh://dev/repo', 'r', undefined, undefined)

test('a conversation goes to a folder trusted there', async () => {
  assert.deepEqual(await move(), { ok: true, cwd: 'ssh://dev/repo', restart: true })
  assert.equal(there.moved, 1)
})

test('one no longer trusted once the agent has stopped is given nothing', async () => {
  there.moved = 0
  there.whileStopping = () => (there.trusted = [])
  const answer = await move()
  assert.equal(there.moved, 0)
  assert.deepEqual(answer, { ok: false, error: 'trust first' })
})
