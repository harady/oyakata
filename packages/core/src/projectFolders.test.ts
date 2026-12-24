import assert from 'node:assert/strict'
import { test } from 'node:test'
import { acpLoadSessionLine, acpNewSessionLine, acpTakesFolders } from './acp.ts'
import { continueInTerminal, createInitialState, forkClaudeChat, forkCodexChat, handOffSession, parseState } from './index.ts'
import { aboutFolder, addSessionFolder, folderArgs, foldersToGive, howFolderIsAdded, isNewSessionFolder, otherProjectFolders, removeSessionFolder, viewableFolders, withoutFolders } from './projectFolders.ts'
import { PROJECT_FOLDERS_MAX, cleanProjectFolders, setRepositoryPreference } from './repositoryPreferences.ts'
import { parseSettings, trustFolder } from './settings.ts'
import { cleanWorktree } from './worktrees.ts'

test('a project keeps its other folders: full paths on this computer, each once, never its own', () => {
  assert.deepEqual(cleanProjectFolders(['C:\\work\\api', 'c:/work/api/', 'C:\\work\\web', '\\\\server\\share', 'docs', '', 3, '/srv/docs'], 'C:\\Work\\Web'), ['C:\\work\\api', '/srv/docs'])
  assert.equal(cleanProjectFolders([], '/web'), undefined)
  assert.equal(cleanProjectFolders('api', '/web'), undefined)
  assert.equal(cleanProjectFolders(Array.from({ length: 40 }, (_, i) => `/f${i}`), '/web')!.length, PROJECT_FOLDERS_MAX)
})

test('the folders are saved with the project, and settings saved before have none', () => {
  let state = setRepositoryPreference(createInitialState(), '/work/web', { folders: ['/work/api'] }, 'linux')
  const read = parseSettings(JSON.parse(JSON.stringify(state.settings)))
  assert.deepEqual(read.repositoryPreferences, [{ folder: '/work/web', folders: ['/work/api'] }])
  state = setRepositoryPreference(state, '/work/web', { folders: [] }, 'linux')
  assert.equal(state.settings?.repositoryPreferences, undefined)
  assert.deepEqual(parseSettings({ repositoryPreferences: [{ folder: '/work/web', base: 'main' }] }).repositoryPreferences, [{ folder: '/work/web', base: 'main' }])
})

test('a session is given the folders of its project, in a worktree of it too', () => {
  const { settings } = setRepositoryPreference(createInitialState(), '/work/web', { folders: ['/work/api'] }, 'linux')
  assert.deepEqual(otherProjectFolders(settings, { cwd: '/work/web' }), ['/work/api'])
  const path = '/work/web/.claude/worktrees/calm-otter'
  assert.deepEqual(otherProjectFolders(settings, { cwd: path, worktree: { root: '/work/web', path, branch: 'worktree-calm-otter' } }), ['/work/api'])
  assert.deepEqual(otherProjectFolders(settings, { cwd: '/work/other' }), [])
  // One it runs in already is not given a second time.
  const inside = setRepositoryPreference(createInitialState(), '/work', { folders: ['/work/api', '/docs'] }, 'linux').settings
  assert.deepEqual(otherProjectFolders(inside, { cwd: '/work' }), ['/docs'])
})

test('opened through links, a session in a worktree has the folders of its project, each in the worktree made there', () => {
  const { settings } = setRepositoryPreference(createInitialState(), '/link/web', { folders: ['/link/api/src', '/docs'] }, 'linux')
  const path = '/work/.worktrees/calm-otter/web'
  const api = { root: '/work/api', path: '/work/.worktrees/calm-otter/api', branch: 'worktree-calm-otter' }
  const worktree = { root: '/work/web', path, branch: api.branch, openedAt: '/link/web', others: [{ ...api, links: [{ folder: '/link/api/src', place: '/work/api/src' }] }] }
  assert.deepEqual(otherProjectFolders(settings, { cwd: path, worktree }), ['/work/.worktrees/calm-otter/api/src', '/docs'])
  // Without them it would be given none, and then the folder itself.
  assert.deepEqual(otherProjectFolders(settings, { cwd: path, worktree: { ...worktree, openedAt: undefined } }), [])
  assert.deepEqual(otherProjectFolders(settings, { cwd: path, worktree: { ...worktree, others: [api] } }), ['/link/api/src', '/docs'])
  // Kept with the session, but for a place that is not in its repository.
  assert.deepEqual(cleanWorktree(JSON.parse(JSON.stringify(worktree))), worktree)
  assert.equal(cleanWorktree({ ...worktree, links: [{ folder: '/link/x', place: '/elsewhere' }, 3, null] })!.links, undefined)
})

test('a folder that is not there, or that nobody trusted, is left out and said', () => {
  const sorted = foldersToGive(['/api', '/gone', '/strange', '//server/x'], { trusted: (f) => f !== '/strange', there: (f) => f !== '/gone' })
  assert.deepEqual(sorted, { given: ['/api'], leftOut: [{ path: '/gone', why: 'missing' }, { path: '/strange', why: 'untrusted' }] })
  assert.deepEqual(withoutFolders(sorted).given, [])
  assert.deepEqual(withoutFolders(sorted).leftOut.at(-1), { path: '/api', why: 'unsupported' })
})

test('the side panel can show a session its own folder and the trusted ones of its project', () => {
  const state = trustFolder(setRepositoryPreference(createInitialState(), '/work/web', { folders: ['/work/api', '/strange'] }, 'linux'), '/work/api')
  assert.deepEqual(viewableFolders(state.settings, { cwd: '/work/web' }), ['/work/web', '/work/api'])
  assert.deepEqual(viewableFolders(undefined, { cwd: '/work/web' }), ['/work/web'])
  // On another machine, those on the same one.
  assert.deepEqual(viewableFolders(undefined, { cwd: 'ssh://box/work/web' }), ['ssh://box/work/web'])
  const mixed = trustFolder(trustFolder(setRepositoryPreference(createInitialState(), 'ssh://box/work/web', { folders: ['ssh://box/work/api', '/work/api'] }, 'linux'), '/work/api'), 'ssh://box/work/api')
  assert.deepEqual(viewableFolders(mixed.settings, { cwd: 'ssh://box/work/web' }), ['ssh://box/work/web', 'ssh://box/work/api'])
  assert.deepEqual(viewableFolders(undefined, { cwd: 'other://box/work' }), [])
})

test('a folder added to a session is kept with it, given once, and can be taken away', () => {
  const start = { ...createInitialState(), sessions: [{ id: 's', vendor: 'codex' as const, cwd: '/work/web', title: 's', createdAt: 1 }] }
  const state = addSessionFolder(addSessionFolder(addSessionFolder(start, 's', '/work/api'), 's', '/work/api/'), 's', '/work/web')
  assert.deepEqual(state.sessions[0]!.addedFolders, ['/work/api'])
  assert.deepEqual(otherProjectFolders(state.settings, state.sessions[0]!), ['/work/api'])
  // Saved and read again, and gone from the session when it was the last one.
  assert.deepEqual(parseState(JSON.parse(JSON.stringify(state)))!.sessions[0]!.addedFolders, ['/work/api'])
  assert.equal('addedFolders' in removeSessionFolder(state, 's', '/work/api').sessions[0]!, false)
})

test('a session that goes on with another\'s work is given the folders added to that one', () => {
  const conversation = '0140f63e-375c-4363-ab0a-9f192e0a26f5'
  const chat = { id: 's', vendor: 'claude' as const, cwd: '/work/web', title: 's', createdAt: 1, chatOnly: true as const, view: 'chat' as const, vendorSessionId: conversation }
  const state = addSessionFolder({ ...createInitialState(), sessions: [chat] }, 's', '/work/api')
  const codex = { ...state, sessions: [{ ...state.sessions[0]!, vendor: 'codex' as const }] }
  const made = [forkClaudeChat(state, 's', 'copy', 'c'), forkCodexChat(codex, 's', 'copy', 'c'), continueInTerminal(state, 's', 'c'), handOffSession(state, 's', 'codex', 'c')]
  for (const one of made) assert.deepEqual(one?.session.addedFolders, ['/work/api'])
  // Each has its own from then on.
  assert.deepEqual(removeSessionFolder(made[0]!.state, 'c', '/work/api').sessions.map((s) => s.addedFolders), [['/work/api'], undefined])
})

test('a folder the session already works in is not one to add', () => {
  const state = setRepositoryPreference(createInitialState(), '/work/web', { folders: ['/work/api'] }, 'linux')
  const session = { cwd: '/work/web', addedFolders: ['/work/docs'] }
  for (const folder of ['/work/web', '/work/web/src', '/work/api/', '/work/docs']) assert.equal(isNewSessionFolder(state.settings, session, folder), false, folder)
  assert.equal(isNewSessionFolder(state.settings, session, '/work/other'), true)
})

test('a folder reaches a running session at once, or with a restart that keeps its conversation', () => {
  const has = { hasConversation: true }
  assert.equal(howFolderIsAdded('claude', 'stream', has), 'live')
  assert.equal(howFolderIsAdded('codex', 'codex', has), 'restart')
  assert.equal(howFolderIsAdded('codex', 'terminal', has), 'restart')
  assert.equal(howFolderIsAdded('codex', 'terminal', { hasConversation: false }), null)
  assert.equal(howFolderIsAdded('antigravity', 'acp', { ...has, acpSays: true }), 'restart')
  assert.equal(howFolderIsAdded('antigravity', 'acp', has), null)
  assert.equal(howFolderIsAdded('grok', 'acp', { ...has, acpSays: true }), null)
  assert.equal(howFolderIsAdded('opencode', 'terminal', has), null)
})

test('a message about another folder says which, and one about the agent’s own does not', () => {
  assert.equal(aboutFolder({ cwd: '/work/web' }, '/work/web', 'Fix it'), 'Fix it')
  assert.equal(aboutFolder({ cwd: '/work/web/src' }, '/work/web', 'Fix it'), 'Fix it')
  assert.equal(aboutFolder({ cwd: '/work' }, '/work/api', 'Fix it'), 'This is about the folder "/work/api".\n\nFix it', 'a repository in its folder: the files are named from there')
  assert.equal(aboutFolder({ cwd: '/work/web' }, '/work/api', 'Fix it'), 'This is about the folder "/work/api".\n\nFix it')
})

test('each folder is one word with its option, so no word after it is taken for a folder', () => {
  for (const vendor of ['claude', 'codex', 'antigravity', 'grok'] as const) assert.deepEqual(folderArgs(vendor, ['/my api', '/docs']), ['--add-dir=/my api', '--add-dir=/docs'])
  assert.deepEqual(folderArgs('opencode', ['/api']), [])
})

test('an ACP agent is given folders when a session is opened and loaded, if it says it takes them', () => {
  assert.equal(acpTakesFolders({ agentCapabilities: { sessionCapabilities: { additionalDirectories: {} } } }), true)
  assert.equal(acpTakesFolders({ agentCapabilities: { sessionCapabilities: { list: {} } } }), false)
  assert.equal(acpTakesFolders({}), false)
  assert.deepEqual(JSON.parse(acpNewSessionLine(1, '/w', ['/api'])).params, { cwd: '/w', additionalDirectories: ['/api'], mcpServers: [] })
  assert.deepEqual(JSON.parse(acpLoadSessionLine(2, 's-1', '/w', ['/api'])).params, { sessionId: 's-1', cwd: '/w', additionalDirectories: ['/api'], mcpServers: [] })
})
