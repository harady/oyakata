// Coming back from another machine (main/moveHere.ts), with stand-ins for all it calls: what is said of
// a Codex conversation whose account has no folder here any more.

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Session } from '@oyakata/core'
import { idleImports, loadAsBuilt } from './mainImports.ts'

const base = mkdtempSync(join(tmpdir(), 'oyakata-move-here-'))
after(() => rmSync(base, { recursive: true, force: true }))
const folder = join(base, 'codex-work')
const target = join(base, 'shop')

const { idle, besides } = idleImports(['moveHere'], ['./vendorHome'])
loadAsBuilt({
  ...idle,
  electron: `export const app = { getVersion: () => '1.0.0' }`,
  './appState': besides('./appState', { appState: `() => ({ version: 2, sessions: [], workbenches: [], settings: ${JSON.stringify({ accounts: { codex: [{ name: 'Work', folder }] } })} })` }),
  './machineReady': besides('./machineReady', { reachForFolder: '() => Promise.resolve(true)' }),
  './farWorktrees': besides('./farWorktrees', {
    farMoveSource: `() => Promise.resolve({ recordBytes: 10, entered: false, look: { ok: true, source: { top: '/shop', inside: '', branch: null, commit: 'c1', state: 's', first: 'c0', recent: [], changed: [], deleted: 0, stays: [], changedBytes: 0 } } })`,
    farMoveSends: '() => Promise.resolve({ holds: true, commits: 0, known: [], which: [] })',
  }),
  './moveTarget': besides('./moveTarget', { lookAtTarget: '(root) => Promise.resolve({ same: true, root, branch: null, tips: [] })' }),
  // Codex ends at once where the folder its account names is not there.
  './agentHere': besides('./agentHere', { agentHere: '(settings, vendor, account) => ({ command: vendor, env: account.folder })' }),
  './sideProgram': besides('./sideProgram', { sideProgramHere: '(command, folder, env) => env' }),
  './codexHandOver': `import { existsSync } from 'node:fs'\n${besides('./codexHandOver', { takesHandOver: `(home) => existsSync(home) ? Promise.resolve(true) : Promise.reject(new Error('ended'))` })}`,
})
const { planHere } = await import('./main/moveHere.ts')

test('a Codex conversation comes back to an account whose folder was removed since the app started', async () => {
  const session: Session & { vendorSessionId: string } = {
    id: 's', vendor: 'codex', cwd: 'ssh://dev-box/shop', title: 'Shop', createdAt: 1, vendorSessionId: 'thread',
    movedFrom: { cwd: target, commit: 'c1', account: { name: 'Work', folder } },
  }
  assert.ok(!existsSync(folder))
  const plan = await planHere(session, target)
  assert.equal(plan?.blocked, null, JSON.stringify(plan))
})
