import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppState, Machine } from '@oyakata/core'
import type { FarFolderParts } from './main/farSessionFolder.ts'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { farSessionFolder } = await import('./main/farSessionFolder.ts')

const state = (cwds: string[], trustedFolders: string[] = [], draft = false) => ({ sessions: cwds.map((cwd) => ({ cwd, draft })), settings: { trustedFolders } }) as unknown as AppState
const known = state(['C:/work/docs', 'ssh://Box/home/me/app'])

function parts(over: Partial<FarFolderParts> = {}): { parts: FarFolderParts; asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    parts: {
      reach: async (m: Machine) => (asked.push(`reach ${m.name}`), null),
      folders: async (m, path) => (asked.push(`folder ${m.name} ${path}`), { path, folders: [], git: true }),
      agent: async (m, vendor) => (asked.push(`agent ${m.name} ${vendor}`), 'ready'),
      ...over,
    },
  }
}
const said = (r: { folder: string } | { error: string }) => ('error' in r ? r.error : `starts in ${r.folder}`)

test('a folder on a machine worked on is found there', async () => {
  const { parts: p, asked } = parts()
  assert.equal(said(await farSessionFolder(' ssh://box/home/me/api ', 'claude', known, p)), 'starts in ssh://box/home/me/api')
  assert.deepEqual(asked, ['reach box', 'folder box /home/me/api', 'agent box claude'])
  assert.equal(said(await farSessionFolder('ssh://pc/C:/Users/me/api', 'shell', state(['ssh://pc/C:/work']), p)), 'starts in ssh://pc/C:/Users/me/api')
  assert.equal(said(await farSessionFolder('wsl://Ubuntu/home/me', 'claude', state([], ['wsl://Ubuntu/home/me']), p)), 'starts in wsl://Ubuntu/home/me')
})

test('a machine not worked on is never called', async () => {
  const { parts: p, asked } = parts()
  for (const s of [known, null, state(['ssh://other/home/me'], [], true)]) assert.match(said(await farSessionFolder('ssh://other/home/me', 'claude', s, p)), /no session has been started on other yet/)
  // The same name of another kind is another machine.
  assert.match(said(await farSessionFolder('wsl://box/home/me', 'claude', known, p)), /no session has been started on box yet/)
  assert.equal(asked.length, 0)
})

test('what is no place is refused', async () => {
  const { parts: p, asked } = parts()
  for (const text of ['http://box/home', 'ssh://-oProxyCommand=x/home', 'ssh://box/home/me/../root', 'ssh:///home']) assert.match(said(await farSessionFolder(text, 'claude', known, p)), /is written as ssh:/, text)
  assert.equal(asked.length, 0)
})

test('and what kind of stop it was', async () => {
  const why = async (over: Partial<FarFolderParts>, place = 'ssh://box/home/me/api') => {
    const r = await farSessionFolder(place, 'claude', known, parts(over).parts)
    return 'why' in r ? r.why : null
  }
  assert.equal(await why({}), null)
  assert.equal(await why({}, 'ssh://other/home/me'), 'unknown')
  for (const problem of ['first', 'sessions'] as const) assert.equal(await why({ reach: async () => ({ problem, message: '' }) }), 'connect')
  assert.equal(await why({ reach: async () => ({ problem: 'other', message: '' }) }), 'apart')
  assert.equal(await why({ folders: async () => { throw new Error('It went') } }), 'apart')
  assert.equal(await why({ folders: async () => ({ problem: 'missing' }) }), 'folder')
  assert.equal(await why({ agent: async () => 'not-installed' }), 'agent')
})

test('the answer says where it stopped', async () => {
  const at = async (over: Partial<FarFolderParts>) => said(await farSessionFolder('ssh://box/home/me/api', 'claude', known, parts(over).parts))
  assert.match(await at({ reach: async () => ({ problem: 'first', message: '' }) }), /nothing of the app's yet/)
  assert.match(await at({ reach: async () => ({ problem: 'sessions', message: '' }) }), /an earlier Oyakata still runs sessions on box/)
  assert.equal(await at({ reach: async () => ({ problem: 'other', message: 'Connection refused' }) }), 'oyakata: could not connect to box, so nothing was started: Connection refused')
  assert.match(await at({ folders: async () => { throw new Error('It went') } }), /box was reached, but did not say .* It went/)
  assert.equal(await at({ folders: async () => ({ problem: 'missing' }) }), 'oyakata: the folder is not there on box: /home/me/api')
  assert.match(await at({ folders: async () => ({ problem: 'denied' }) }), /cannot be opened on box/)
  assert.match(await at({ folders: async () => ({ path: '/', folders: [], git: false, drives: true }) }), /not its drives/)
  assert.equal(await at({ agent: async () => 'not-installed' }), 'oyakata: Claude was not found on box, so nothing was started')
  // Not signed in: its session says so, as on this computer.
  assert.match(await at({ agent: async () => 'needs-sign-in' }), /^starts in/)
})

test('for a run nobody is there for, a folder not trusted is said before anything there is read', async () => {
  const { parts: p, asked } = parts({ trusts: () => false })
  const no = await farSessionFolder('ssh://box/home/me/api', 'shell', known, p)
  assert.deepEqual([said(no), 'why' in no && no.why], ['oyakata: the folder is not trusted on box, so nothing was started: /home/me/api', 'trust'])
  assert.deepEqual(asked, ['reach box'])
})

test('on another machine by that name nothing there is read, and the answer says so', async () => {
  const { parts: p, asked } = parts({ known: () => false })
  const no = await farSessionFolder('ssh://box/home/me/api', 'shell', known, p)
  assert.match(said(no), /^oyakata: another machine answers to box now, so nothing was started/)
  assert.deepEqual(asked, ['reach box'])
})

test('a run nobody is there for says there that the folder is not trusted: saving the task asks about it again', async () => {
  const { parts: p, asked } = parts({ known: () => false, trusts: () => false })
  const no = await farSessionFolder('ssh://box/home/me/api', 'shell', known, p)
  assert.deepEqual(['why' in no && no.why, asked], ['trust', ['reach box']])
})

test('which machine it was is read before anything there is waited for', async () => {
  let times = 0
  const { parts: p } = parts({ replaced: () => times, folders: async (_m, path) => (times++, { path, folders: [], git: true }) })
  assert.deepEqual(await farSessionFolder('ssh://box/home/me/api', 'shell', known, p), { folder: 'ssh://box/home/me/api', replacedSeen: 0 })
})
