import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cleanWorktree,
  worktreeLabel,
  groupSessions,
  folderToTrust,
  githubWorkItem,
  handOffSession,
  isFolderIn,
  isWorktreeName,
  takenWorktreeNames,
  openDraft,
  parseState,
  savedState,
  startDraft,
  updateDraft,
  worktreeBranch,
  worktreeName,
  worktreeToDelete,
  worktreesNotTold,
  worktreesToDelete,
  cleanBranchPrefix,
  cleanStartingPoint,
  worktreeNameFrom,
  setBranchPrefix,
  setWorktreeFolder,
  worktreeOptions,
  parseSettings,
  createInitialState,
  type AppState,
} from './index.ts'

test('a worktree gets a three-word name, none taken, and a branch named after it', () => {
  let n = 0
  const sequence = () => [0, 0, 0, 0.5, 0.5, 0.5][n++ % 6]!
  const first = worktreeName([], sequence)
  assert.match(first, /^[a-z]+-[a-z]+-[a-z]+$/)
  assert.ok(isWorktreeName(first))
  n = 0
  assert.notEqual(worktreeName([first], sequence), first)
  assert.equal(worktreeBranch('bright-running-fox'), 'worktree-bright-running-fox')
  // A branch kept when its worktree went takes its name too.
  assert.deepEqual(takenWorktreeNames(['calm-fox'], ['worktree-quiet-owl', ' main', 'feature/x', '']), ['calm-fox', 'quiet-owl'])
  assert.equal(isWorktreeName('../etc'), false)
})

test('a name typed for a new worktree is made plain; a starting point must plainly be a branch', () => {
  assert.equal(worktreeNameFrom('Fix login bug'), 'fix-login-bug')
  assert.equal(worktreeNameFrom('  feature/Ｘ_2  '), 'feature-x-2')
  assert.equal(worktreeNameFrom('ログイン'), undefined)
  assert.equal(worktreeNameFrom(''), undefined)
  assert.equal(worktreeNameFrom('a'.repeat(80))?.length, 63)
  assert.equal(cleanStartingPoint('origin/main'), 'origin/main')
  assert.equal(cleanStartingPoint('feature/x'), 'feature/x')
  for (const name of ['fix/#12', 'bump/@types/node', 'a+b', 'caf\u00e9/(draft)', 'v1.2']) assert.equal(cleanStartingPoint(name), name)
  for (const bad of ['-x', '+x', '../x', 'a..b', 'a b', 'a\u0000b', 'main@{1}', '@', 'main~1', 'a^', 'a:b', 'a*', 'a?', 'a[b', 'a\\b', 'a/.b', 'x.', 'x.lock', 'x/', '', 'x'.repeat(251), 42]) assert.equal(cleanStartingPoint(bad), undefined, String(bad))
})

test('a branch prefix of the user’s own: one git takes, kept in settings, used for names', () => {
  assert.equal(cleanBranchPrefix('claude/'), 'claude/')
  assert.equal(cleanBranchPrefix(''), '')
  for (const bad of ['-x', '/x', '.x', 'a..b', 'a//b', 'a b', 'x.lock/', 'a/.b', 'x'.repeat(41), 'a~b']) assert.equal(cleanBranchPrefix(bad), undefined, bad)
  assert.equal(worktreeBranch('calm-fox', 'claude/'), 'claude/calm-fox')
  assert.deepEqual(takenWorktreeNames([], ['claude/quiet-owl', 'worktree-old'], 'claude/'), ['quiet-owl'])
  let s = setBranchPrefix(createInitialState(), 'claude/')
  s = setWorktreeFolder(s, 'D:\\worktrees')
  assert.deepEqual(worktreeOptions(s.settings), { folder: 'D:\\worktrees', branchPrefix: 'claude/' })
  // Read back as saved; one git would not take, or the default, is not kept.
  assert.deepEqual(worktreeOptions(parseSettings({ branchPrefix: 'claude/', worktreeFolder: 'D:\\worktrees' })), { folder: 'D:\\worktrees', branchPrefix: 'claude/' })
  assert.equal(parseSettings({ branchPrefix: '../x' }).branchPrefix, undefined)
  assert.equal(setBranchPrefix(s, 'worktree-').settings?.branchPrefix, undefined)
  assert.deepEqual(worktreeOptions(setWorktreeFolder(s, '').settings), { branchPrefix: 'claude/' })
  assert.deepEqual(worktreeOptions(undefined), { branchPrefix: 'worktree-' })
})

test('a draft started in a worktree runs there, keeping its repository and branch', () => {
  const opened = openDraft(createInitialState(), { vendor: 'shell', cwd: '/work/app' })
  const id = opened.session.id
  let state: AppState = updateDraft(opened.state, id, { useWorktree: true })
  assert.equal(state.sessions.find((s) => s.id === id)?.useWorktree, true)
  state = startDraft(state, id, { worktree: { cwd: '/work/app/.claude/worktrees/calm-fox', path: '/work/app/.claude/worktrees/calm-fox', root: '/work/app', branch: 'worktree-calm-fox' } })
  const s = state.sessions.find((x) => x.id === id)!
  assert.deepEqual([s.cwd, s.worktree, s.useWorktree, s.draft], ['/work/app/.claude/worktrees/calm-fox', { path: '/work/app/.claude/worktrees/calm-fox', root: '/work/app', branch: 'worktree-calm-fox' }, undefined, undefined])
  // Kept across a restart; a broken one is dropped.
  const saved = JSON.parse(JSON.stringify(state))
  assert.deepEqual(parseState(saved)!.sessions.find((x) => x.id === s.id)?.worktree, s.worktree)
  saved.sessions.find((x: { id: string }) => x.id === s.id).worktree = { root: '/work/app', path: '/w', branch: 'a b;rm' }
  assert.equal(parseState(saved)!.sessions.find((x) => x.id === s.id)?.worktree, undefined)
  assert.equal(cleanWorktree({ root: 'C:\\work\\app', path: 'C:\\work\\app\\.claude\\worktrees\\x', branch: 'worktree-x' })?.branch, 'worktree-x')
  assert.equal(cleanWorktree({ root: '/work/app', branch: 'worktree-x' }), undefined)
})

test('a session in a worktree is listed with its repository', () => {
  const sessions = [
    { id: 'a', vendor: 'shell' as const, cwd: '/work/app', title: 'a', createdAt: 1 },
    { id: 'b', vendor: 'shell' as const, cwd: '/work/app/.claude/worktrees/calm-fox', title: 'b', createdAt: 2, worktree: { root: '/work/app', path: '/work/app/.claude/worktrees/calm-fox', branch: 'worktree-calm-fox' } },
  ]
  const groups = groupSessions(sessions, { groupBy: 'folder', sortBy: 'created', ascending: false }, { platform: 'linux', statusOf: () => 'running', startOfToday: 0 })
  assert.deepEqual(groups.map((g) => [g.label, g.detail, g.sessions.map((s) => s.id)]), [['app', '/work/app', ['b', 'a']]])
})

test('a session in a folder of a worktree is listed with that folder of the repository', () => {
  const tree = { root: 'C:\\work\\app', path: 'C:\\work\\app\\.claude\\worktrees\\dev', branch: 'feature/x', existing: true as const }
  const sessions = [
    { id: 'a', vendor: 'shell' as const, cwd: 'C:\\work\\app\\web', title: 'a', createdAt: 1 },
    { id: 'b', vendor: 'shell' as const, cwd: 'C:\\work\\app\\.claude\\worktrees\\dev\\web\\', title: 'b', createdAt: 2, worktree: tree },
    { id: 'c', vendor: 'shell' as const, cwd: 'C:\\work\\app\\.claude\\worktrees\\dev', title: 'c', createdAt: 3, worktree: tree },
  ]
  const groups = groupSessions(sessions, { groupBy: 'folder', sortBy: 'created', ascending: false }, { platform: 'win32', statusOf: () => 'running', startOfToday: 0 })
  assert.deepEqual(groups.map((g) => [g.label, g.detail, g.sessions.map((s) => s.id)]).sort(), [['app', 'C:\\work\\app', ['c']], ['web', 'C:\\work\\app\\web', ['b', 'a']]])
})

test('a session started in a worktree that was there already keeps it, never deleting it', () => {
  const opened = openDraft(createInitialState(), { vendor: 'shell', cwd: '/work/app/.claude/worktrees/dev' })
  const id = opened.session.id
  const tree = { root: '/work/app', path: '/work/app/.claude/worktrees/dev', branch: 'feature/x', existing: true as const }
  const state = startDraft(opened.state, id, { worktree: { ...tree, cwd: '/work/app/.claude/worktrees/dev' } })
  const s = state.sessions.find((x) => x.id === id)!
  assert.deepEqual(s.worktree, tree)
  assert.equal(worktreeToDelete(state.sessions, s), null)
  // Kept across a restart, under a key of its own: a version that reads only `worktree` (and would
  // take it for one made for the session) does not see it.
  const saved = JSON.parse(JSON.stringify(savedState(state)))
  const written = saved.sessions.find((x: { id: string }) => x.id === id)
  assert.deepEqual([written.worktree, written.existingWorktree], [undefined, { root: tree.root, path: tree.path, branch: tree.branch }])
  assert.deepEqual(parseState(saved)!.sessions.find((x) => x.id === id)?.worktree, tree)
  // One made for a session stays under `worktree`.
  const made = { root: '/work/app', path: '/work/app/.claude/worktrees/calm-fox', branch: 'worktree-calm-fox' }
  const both = savedState({ ...state, sessions: [...state.sessions, { id: 'm', vendor: 'shell', cwd: made.path, title: 'm', createdAt: 9, worktree: made }] }) as { sessions: { id: string; worktree?: unknown }[] }
  assert.deepEqual(both.sessions.find((x) => x.id === 'm')?.worktree, made)
  assert.deepEqual(cleanWorktree({ ...tree, branch: '' }), { ...tree, branch: '' })
  // Only an existing one may be on no branch.
  assert.equal(cleanWorktree({ root: '/work/app', path: '/w', branch: '' }), undefined)
})

test('a worktree made on a branch that was there already is deleted with its session, its branch never', () => {
  const opened = openDraft(createInitialState(), { vendor: 'shell', cwd: '/work/app' })
  const id = opened.session.id
  const tree = { root: '/work/app', path: '/work/app/.claude/worktrees/topic-docs', branch: 'topic/docs', keepsBranch: true as const }
  const state = startDraft(opened.state, id, { worktree: { ...tree, cwd: tree.path } })
  const s = state.sessions.find((x) => x.id === id)!
  assert.deepEqual(s.worktree, tree)
  // Its worktree is the session's to delete.
  assert.deepEqual(worktreeToDelete(state.sessions, s), tree)
  // Kept under a key of its own, which a version that does not know to keep the branch never reads.
  const saved = JSON.parse(JSON.stringify(savedState(state)))
  const written = saved.sessions.find((x: { id: string }) => x.id === id)
  assert.deepEqual([written.worktree, written.worktreeOnBranch], [undefined, { root: tree.root, path: tree.path, branch: tree.branch }])
  assert.deepEqual(parseState(saved)!.sessions.find((x) => x.id === id)?.worktree, tree)
  assert.deepEqual(cleanWorktree({ ...tree, keepsBranch: 'yes' }), { root: tree.root, path: tree.path, branch: tree.branch })
})

test('a worktree made for a session is deleted with it, unless another session works in it', () => {
  const tree = { root: 'C:\\work\\app', path: 'C:\\work\\app\\.claude\\worktrees\\calm-fox', branch: 'worktree-calm-fox' }
  const a = { id: 'a', cwd: tree.path, worktree: tree }
  const other = { id: 'b', cwd: 'C:\\work\\app' }
  assert.deepEqual(worktreeToDelete([a, other], a), tree)
  // Another session in a folder of it (started there with ＋, say), its path written otherwise.
  const inside = { id: 'c', cwd: 'c:/Work/App/.claude/worktrees/calm-fox/src' }
  assert.equal(worktreeToDelete([a, other, inside], a), null)
  assert.equal(worktreeToDelete([a], { id: 'n', cwd: '/x' }), null)
  assert.ok(isFolderIn('/work/app/src', '/work/app/'))
  assert.equal(isFolderIn('/work/apple', '/work/app'), false)
})

test('one GitHub work item survives saved worktrees and older state has no link', () => {
  const issue = 'https://github.com/example/app/issues/42'
  const pull = 'https://github.com/example/app/pull/14'
  assert.deepEqual(githubWorkItem(`${issue}?source=menu#issuecomment-17`), { url: issue, kind: 'issues', number: '42' })
  assert.deepEqual(githubWorkItem(pull), { url: pull, kind: 'pull', number: '14' })
  assert.equal(githubWorkItem('https://github.com.example.invalid/example/app/issues/42'), undefined)
  assert.equal(githubWorkItem('https://github.com/example/app/issues/0'), undefined)
  const opened = openDraft(createInitialState(), { vendor: 'shell', cwd: '/work/app' })
  const tree = { root: '/work/app', path: '/work/app/topic', branch: 'topic' }
  for (const worktree of [tree, { ...tree, githubLink: pull, keepsBranch: true as const }, { ...tree, githubLink: issue }]) {
    const started = startDraft(opened.state, opened.session.id, { worktree: { ...worktree, cwd: worktree.path } })
    assert.deepEqual(parseState(savedState(started))?.sessions.find((session) => session.id === opened.session.id)?.worktree, worktree)
  }
  assert.deepEqual(cleanWorktree({ ...tree, githubLink: 'https://example.invalid' }), tree)
})

test('a session handed off from one in a worktree works there too, and keeps it while either is there', () => {
  const tree = { root: '/work/app', path: '/work/app/.claude/worktrees/calm-fox', branch: 'worktree-calm-fox' }
  const base = createInitialState()
  const from = { id: 's_a', vendor: 'claude' as const, cwd: tree.path, title: 'A', createdAt: 1, worktree: tree }
  const handed = handOffSession({ ...base, sessions: [from] }, 's_a', 'codex', 's_b')!
  assert.deepEqual([handed.session.cwd, handed.session.worktree], [tree.path, tree])
  const sessions = handed.state.sessions
  assert.equal(worktreeToDelete(sessions, sessions[0]!), null)
  assert.deepEqual(worktreeToDelete([handed.session], handed.session), tree)
})

test('one made side by side keeps its name, as its folder is called as its repository is', () => {
  const tree = { root: '/work/web', path: '/work/.worktrees/login/web', branch: 'worktree-login' }
  assert.deepEqual(cleanWorktree({ ...tree, name: 'login' }), { ...tree, name: 'login' })
  assert.equal(worktreeLabel({ ...tree, name: 'login' }), 'login')
  // Saved by an earlier version, or not a name of the app's: called as its folder is.
  assert.deepEqual(cleanWorktree({ ...tree, name: '../x' }), tree)
  assert.equal(worktreeLabel(tree), 'web')
  assert.equal(worktreeLabel({ path: 'C:\\work\\app\\.claude\\worktrees\\x' }), 'x')
})

test('trusting the folder of a session in a worktree made for it trusts the repository', () => {
  const worktree = { root: '/work/project', path: '/work/.worktrees/one/project', branch: 'worktree-one' }
  assert.equal(folderToTrust({ cwd: '/work/project' }), '/work/project')
  assert.equal(folderToTrust({ cwd: worktree.path, worktree }), '/work/project')
  assert.equal(folderToTrust({ cwd: `${worktree.path}/apps/web`, worktree }), '/work/project/apps/web')
  // One that was there before the session is asked about as the folder it is.
  assert.equal(folderToTrust({ cwd: worktree.path, worktree: { ...worktree, existing: true } }), worktree.path)
})

test('a worktree another session opened through a link is not deleted', () => {
  const tree = { root: '/disk/app', path: '/disk/app/.claude/worktrees/calm-fox', branch: 'worktree-calm-fox', others: [{ root: '/disk/api', path: '/disk/api/.claude/worktrees/calm-fox', branch: 'worktree-calm-fox' }] }
  const made = { id: 'made', cwd: tree.path, worktree: tree }
  const placeOf = (folder: string) => (folder.startsWith('/gone') || folder.startsWith('oyakata-machine:') ? undefined : folder.replace(/^\/link/, '/disk'))
  const beside = (cwd: string) => [made, { id: 'beside', cwd }]
  assert.equal(worktreeToDelete(beside('/link/app/.claude/worktrees/calm-fox/src'), made, placeOf), null)
  assert.deepEqual(worktreesToDelete(beside('/link/app/.claude/worktrees/calm-fox/src'), made, placeOf), [])
  // In one made with it: that one stays, and its own goes.
  assert.deepEqual(worktreesToDelete(beside('/link/api/.claude/worktrees/calm-fox'), made, placeOf), [tree])
  // Elsewhere, not there, or on another machine: as by the paths alone.
  for (const cwd of ['/link/app', '/link/app/.claude/worktrees/calm-fox-2', '/gone/app', 'oyakata-machine:ssh:box/app']) assert.equal(worktreesToDelete(beside(cwd), made, placeOf).length, 2, cwd)
  // The worktree itself saved by the link, and the other session by its real place.
  const linked = { id: 'linked', cwd: '/link/app/w', worktree: { root: '/link/app', path: '/link/app/w', branch: 'worktree-w' } }
  assert.equal(worktreeToDelete([linked, { id: 'beside', cwd: '/disk/app/w' }], linked, placeOf), null)
})

test('a worktree stays when it is not known whether another session works in it, and is told of', () => {
  const api = { root: '/disk/api', path: '/disk/api/w', branch: 'worktree-w' }
  const tree = { root: '/disk/app', path: '/disk/app/w', branch: 'worktree-w', others: [api] }
  const made = { id: 'made', cwd: tree.path, worktree: tree }
  const beside = (cwd: string) => [made, { id: 'beside', cwd }]
  const placeOf = (...unknown: string[]) => (folder: string) => (unknown.includes(folder) ? null : folder.startsWith('/gone') ? undefined : folder)
  const both = (sessions: Parameters<typeof worktreesToDelete>[0], of: Parameters<typeof worktreesToDelete>[2]) =>
    [worktreesToDelete(sessions, made, of), worktreesNotTold(sessions, made, of)]
  // The other session's folder did not answer, or the worktree itself, or nothing did.
  assert.deepEqual(both(beside('/slow/app'), placeOf('/slow/app')), [[], [tree]])
  assert.deepEqual(both(beside('/disk/other'), placeOf(tree.path)), [[], [tree]])
  assert.deepEqual(both(beside('/disk/other'), () => null), [[], [tree]])
  // Only one made with it: that one stays.
  assert.deepEqual(both(beside('/disk/other'), placeOf(api.path)), [[tree], [api]])
  // Known to be in use by the paths: that is what is said.
  assert.deepEqual(both(beside(tree.path), () => null), [[], []])
  // Nobody else, or only one that is not there, can be in it.
  assert.deepEqual(both([made], () => null), [[api, tree], []])
  assert.deepEqual(both(beside('/gone/app'), placeOf(tree.path)), [[api, tree], []])
})
