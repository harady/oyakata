import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addSession,
  archiveSession,
  createInitialState,
  isMobileTerminalLine,
  mobileDeviceName,
  renamedMobileDevice,
  parseMobileAct,
  parseMobileAnswer,
  mobileSnapshot,
  mobileFileName,
  mobileFileProblem,
  MOBILE_FILE_BYTES,
  accountMark,
  mobileStartAccount,
  mobileStartFolder,
  PHONE_FEATURES,
  PHONE_SAYS,
  phoneFeatures,
  phoneMismatch,
  phoneProjectGroups,
  parseMobileStart,
  parseSettings,
  rememberAccount,
  setSessionUnread,
  tailscaleCallerAllowed,
  updateSettings,
  type AppState,
  type Item,
} from './index.ts'

test('the phone lists the sessions not put away, last active first, with what it can show', () => {
  let state: AppState = createInitialState()
  state = addSession(state, { vendor: 'claude', cwd: '/work/app', title: 'Docs' }).state
  state = addSession(state, { vendor: 'shell', cwd: '/work/web', title: 'Build' }).state
  state = addSession(state, { vendor: 'codex', cwd: '/work/api', title: 'Old' }).state
  const [docs, build, old] = state.sessions
  state = { ...state, sessions: state.sessions.map((s) => ({ ...s, lastActiveAt: s.id === build!.id ? 300 : s.id === docs!.id ? 200 : 100 })) }
  state = setSessionUnread(state, docs!.id, true)
  state = archiveSession(state, old!.id)
  const snap = mobileSnapshot(state, (id) => (id === docs!.id ? 'needs-approval' : 'running'), 'ja')
  assert.equal(snap.language, 'ja')
  assert.deepEqual(
    snap.sessions.map((s) => [s.title, s.agent, s.folder, s.status, s.unread, s.hasChat]),
    [
      ['Build', 'Shell', 'web', 'running', false, false],
      ['Docs', 'Claude', 'app', 'needs-approval', true, true],
    ],
  )
})

test('a phone is told the colors of changed lines only when they are not the usual ones', () => {
  const state = createInitialState()
  const told = (s: AppState) => mobileSnapshot(s, () => 'running', 'en')
  assert.equal('diffColors' in told(state), false)
  const set = updateSettings(state, { diffColors: 'blue-orange' })
  assert.equal(told(set).diffColors, 'blue-orange')
  assert.equal('diffColors' in told(updateSettings(set, { diffColors: undefined })), false)
})

test('a session waiting for its folder to be trusted needs the person, and names the whole folder', () => {
  let state: AppState = createInitialState()
  state = addSession(state, { vendor: 'claude', cwd: '/work/app', title: 'Plain' }).state
  state = addSession(state, { vendor: 'claude', cwd: '/trees/app-a', title: 'Tree' }).state
  state = addSession(state, { vendor: 'claude', cwd: '/work/api', title: 'Other' }).state
  state = { ...state, sessions: state.sessions.map((s) => (s.title === 'Tree' ? { ...s, worktree: { root: '/work/app', path: '/trees/app-a', branch: 'a' } } : s)) }
  const waits = new Set(state.sessions.filter((s) => s.title !== 'Other').map((s) => s.id))
  const snap = mobileSnapshot(state, () => 'exited', 'en', (id) => waits.has(id))
  const shown = Object.fromEntries(snap.sessions.map((s) => [s.title, [s.status, s.trustFolder]]))
  // A worktree made for the session: its repository is what is asked about, as on the computer.
  assert.deepEqual(shown, { Plain: ['needs-approval', '/work/app'], Tree: ['needs-approval', '/work/app'], Other: ['exited', undefined] })
})

test('a page offers only what the app on the computer does, also one too old to say', () => {
  const of = (...args: Parameters<typeof phoneFeatures>) => [...phoneFeatures(...args)]
  assert.deepEqual(of(PHONE_SAYS), [...PHONE_FEATURES])
  assert.deepEqual(of({ can: ['terminal-screen'] }), ['terminal-screen'])
  assert.deepEqual(of({ can: ['photos', 'something newer'] }), ['photos'])
  assert.deepEqual(of({}), [])
  assert.deepEqual(of({}, { changes: true, composer: false }), ['photos', 'changes'], '0.1.8')
  assert.deepEqual(of({}, { changes: true, composer: true }), ['photos', 'changes', 'composer', 'chat-parts'], '0.1.9')
  assert.deepEqual(of({ computer: { name: 'desk', version: '0.1.10' } }), ['photos', 'changes', 'composer', 'chat-parts'])
})

test('a phone sends one line of terminal text, with no keys or extra submissions', () => {
  assert.ok(isMobileTerminalLine('  check café 🔎  '))
  assert.ok(isMobileTerminalLine('a'.repeat(4096)))
  for (const text of [null, {}, '', '  ', 'a'.repeat(4097), 'a\rb', 'a\nb', 'a\u2028b', '\x1b[A', '\x03', '\t', '\x7f', '\x9b']) {
    assert.equal(isMobileTerminalLine(text), false)
  }
})

test('a page and an app too far apart say which of them is too old', () => {
  assert.equal(phoneMismatch(PHONE_SAYS), null)
  assert.equal(phoneMismatch({}), null, 'an app from before it said so is still talked with')
  assert.equal(phoneMismatch({ way: { now: 3, oldestPage: 2 } }), 'page')
  assert.equal(phoneMismatch({ way: { now: 3, oldestPage: 1 } }), null)
  assert.equal(phoneMismatch({}, { now: 3, oldestApp: 1 }), 'app')
})

test('a session on another machine names it to the phone, and one here names none', () => {
  let state: AppState = createInitialState()
  for (const cwd of ['/work/app', 'ssh://dev-box/home/me/api', 'wsl://Ubuntu/home/me/api']) state = addSession(state, { vendor: 'claude', cwd, title: cwd }).state
  const named = Object.fromEntries(mobileSnapshot(state, () => 'running', 'en').sessions.map((s) => [s.title, s.machine]))
  assert.deepEqual(named, { '/work/app': undefined, 'ssh://dev-box/home/me/api': 'dev-box', 'wsl://Ubuntu/home/me/api': 'Ubuntu' })
})

test('a phone is offered a folder of another machine only when it was used and is trusted, with its machine named', () => {
  let state: AppState = createInitialState()
  state = addSession(state, { vendor: 'claude', cwd: '/work/app', title: 'Here' }).state
  for (const cwd of ['ssh://dev-box/home/me/api', 'ssh://dev-box/home/me/other', 'wsl://Ubuntu/home/me/api']) state = addSession(state, { vendor: 'claude', cwd, title: 'There' }).state
  const start = (s: AppState) => mobileSnapshot(s, () => 'running', 'en').start
  assert.equal(start(state).elsewhere, undefined)
  state = { ...state, settings: { commands: {}, ...state.settings, trustedFolders: ['ssh://dev-box/home/me/api', 'ssh://dev-box/home/me/unused'] } }
  assert.deepEqual(start(state).elsewhere, [{ path: 'ssh://dev-box/home/me/api', name: 'api', machine: 'dev-box' }])
  assert.deepEqual(start(state).folders, [{ path: '/work/app', name: 'app' }])
  const from = (folder: string) => mobileStartFolder(state, { vendor: 'claude', folder, prompt: 'go' })
  assert.equal(from('ssh://dev-box/home/me/api'), 'ssh://dev-box/home/me/api')
  for (const folder of ['ssh://dev-box/home/me/other', 'ssh://dev-box/home/me/unused', 'wsl://Ubuntu/home/me/api', 'ssh://dev-box/home/me/api/src']) assert.equal(from(folder), null, folder)
})

test('a phone starts a session only in a recent folder, with an agent the app lists', () => {
  let state: AppState = createInitialState()
  state = addSession(state, { vendor: 'claude', cwd: '/work/app', title: 'Docs' }).state
  const snap = mobileSnapshot(state, () => 'running', 'en')
  assert.deepEqual(snap.start.folders, [{ path: '/work/app', name: 'app' }])
  assert.ok(snap.start.agents.some((a) => a.id === 'claude') && !snap.start.agents.some((a) => a.id === 'shell'))
  assert.equal(mobileStartFolder(state, { vendor: 'codex', folder: '/work/app', prompt: 'go' }), '/work/app')
  assert.equal(mobileStartFolder(state, { vendor: 'codex', folder: '/etc', prompt: 'go' }), null)
  assert.equal(mobileStartFolder(state, { vendor: 'shell', folder: '/work/app', prompt: 'go' }), null)
  assert.equal(parseMobileStart({ vendor: 'claude', folder: '/work/app', prompt: '  ' }), null)
  assert.deepEqual(parseMobileStart({ vendor: 'claude', folder: '/work/app', prompt: 'hi' }), { vendor: 'claude', folder: '/work/app', prompt: 'hi' })
})

test('the phone is opened only when asked, and so kept', () => {
  let state: AppState = createInitialState()
  assert.equal(state.settings?.mobile, undefined)
  state = updateSettings(state, { mobile: true })
  assert.equal(state.settings?.mobile, true)
  assert.equal(parseSettings(JSON.parse(JSON.stringify(state.settings))).mobile, true)
  state = updateSettings(state, { mobile: false })
  assert.equal(state.settings?.mobile, undefined)
  assert.equal(parseSettings({ mobile: 'yes' }).mobile, undefined)
})

test('the relay is used only when asked, and so kept', () => {
  let state: AppState = createInitialState()
  assert.equal(state.settings?.mobileRelay, undefined)
  state = updateSettings(state, { mobileRelay: true })
  assert.equal(parseSettings(JSON.parse(JSON.stringify(state.settings))).mobileRelay, true)
  state = updateSettings(state, { mobileRelay: false })
  assert.equal(state.settings?.mobileRelay, undefined)
  assert.equal(parseSettings({ mobileRelay: 1 }).mobileRelay, undefined)
})

test('through Tailscale, only the person this computer belongs to is let in', () => {
  // Not through Tailscale: from this computer itself.
  assert.equal(tailscaleCallerAllowed(undefined, null), true)
  assert.equal(tailscaleCallerAllowed('me@example.com', 'Me@Example.com'), true)
  assert.equal(tailscaleCallerAllowed('friend@example.com', 'me@example.com'), false)
  // The owner not known: no one through Tailscale.
  assert.equal(tailscaleCallerAllowed('me@example.com', null), false)
})

test('a paired phone is named in one short line', () => {
  assert.equal(mobileDeviceName('  iPhone\n Safari  '), 'iPhone Safari')
  assert.equal(mobileDeviceName(''), 'Phone')
  assert.equal(mobileDeviceName(42), 'Phone')
  assert.equal(mobileDeviceName('x'.repeat(100)).length, 60)
})

test('a phone asks only for what the chat does: a message, keys, or Esc', () => {
  assert.deepEqual(parseMobileAct({ kind: 'message', text: 'go on' }), { kind: 'message', text: 'go on' })
  assert.deepEqual(parseMobileAct({ kind: 'message', text: 'go on', read: 12 }), { kind: 'message', text: 'go on', read: 12 })
  assert.deepEqual(parseMobileAct({ kind: 'message', text: 'go on', read: 'now' }), { kind: 'message', text: 'go on' })
  assert.deepEqual(parseMobileAct({ kind: 'escape' }), { kind: 'escape' })
  assert.deepEqual(parseMobileAct({ kind: 'archive' }), { kind: 'archive' })
  assert.deepEqual(parseMobileAct({ kind: 'limit-wait', on: true, limit: { stoppedAt: 1 } }), { kind: 'limit-wait', on: true }, 'the limit is the app’s to say')
  assert.equal(parseMobileAct({ kind: 'limit-wait' }), null)
  assert.deepEqual(parseMobileAct({ kind: 'hand-off', vendor: 'codex', limit: { stoppedAt: 1 } }), { kind: 'hand-off', vendor: 'codex' })
  assert.deepEqual(parseMobileAct({ kind: 'hand-off', vendor: 'codex', account: 'a1b2' }), { kind: 'hand-off', vendor: 'codex', account: 'a1b2' })
  for (const account of ['', 7, 'x'.repeat(101)]) assert.equal(parseMobileAct({ kind: 'hand-off', vendor: 'codex', account }), null)
  for (const vendor of ['shell', 'no-such-agent', undefined]) assert.equal(parseMobileAct({ kind: 'hand-off', vendor }), null)
  assert.deepEqual(parseMobileAct({ kind: 'unarchive', session: 'x' }), { kind: 'unarchive' })
  // Photos are named by the ids the app gave, up to four, with words or without; never a path.
  assert.deepEqual(parseMobileAct({ kind: 'message', text: 'look', photos: ['abc12345_-XY'] }), { kind: 'message', text: 'look', photos: ['abc12345_-XY'] })
  assert.deepEqual(parseMobileAct({ kind: 'message', text: '', photos: ['abc12345'] }), { kind: 'message', text: '', photos: ['abc12345'] })
  assert.equal(parseMobileAct({ kind: 'message', text: 'x', photos: ['C:\\Users\\a.png'] }), null)
  assert.equal(parseMobileAct({ kind: 'message', text: 'x', photos: ['abc12345', 'abc12346', 'abc12347', 'abc12348', 'abc12349'] }), null)
  assert.equal(parseMobileAct({ kind: 'message', text: 'x', photos: 'abc12345' }), null)
  assert.equal(parseMobileAct({ kind: 'message', text: ' ', photos: [] }), null)
  assert.deepEqual(parseMobileAct({ kind: 'message', text: 'x', attachments: [{ path: '/etc/passwd', image: false }] }), { kind: 'message', text: 'x' })
  assert.deepEqual(parseMobileAct({ kind: 'keys', steps: [{ raw: '\x1b[B' }, { text: 'Blue' }, { raw: '\r' }] }), { kind: 'keys', steps: [{ raw: '\x1b[B' }, { text: 'Blue' }, { raw: '\r' }] })
  // Nothing else, and nothing too big.
  assert.equal(parseMobileAct({ kind: 'message', text: '   ' }), null)
  assert.equal(parseMobileAct({ kind: 'message', text: 'x'.repeat(100_001) }), null)
  assert.equal(parseMobileAct({ kind: 'keys', steps: [] }), null)
  assert.equal(parseMobileAct({ kind: 'keys', steps: [{ raw: 'x'.repeat(17) }] }), null)
  assert.equal(parseMobileAct({ kind: 'keys', steps: [{ raw: 'a', text: 'b' }] }), null)
  assert.equal(parseMobileAct({ kind: 'run', command: 'rm -rf /' }), null)
  assert.equal(parseMobileAct(null), null)
})

test('a phone answers an approval only as the chat does', () => {
  assert.deepEqual(parseMobileAnswer({ behavior: 'allow' }), { behavior: 'allow' })
  assert.deepEqual(parseMobileAnswer({ behavior: 'allow', suggestion: 0 }), { behavior: 'allow', suggestion: 0 })
  const save = { behavior: 'allow', suggestion: 0, saveCodexRule: true }
  assert.deepEqual(parseMobileAnswer(save), save)
  assert.equal(parseMobileAnswer({ behavior: 'allow', saveCodexRule: true }), null)
  assert.deepEqual(parseMobileAnswer({ behavior: 'deny', extra: 1 }), { behavior: 'deny' })
  assert.deepEqual(parseMobileAnswer({ behavior: 'deny', reason: 'show the diff', suggestion: 0 }), { behavior: 'deny', reason: 'show the diff' })
  assert.equal(parseMobileAnswer({ behavior: 'deny', reason: 42 }), null)
  assert.equal(parseMobileAnswer({ behavior: 'deny', reason: 'x'.repeat(20_001) }), null)
  assert.deepEqual(parseMobileAnswer({ behavior: 'allow', reason: 'unused' }), { behavior: 'allow' })
  assert.deepEqual(parseMobileAnswer({ behavior: 'plan', approve: true, mode: 'acceptEdits' }), { behavior: 'plan', approve: true, mode: 'acceptEdits' })
  assert.deepEqual(parseMobileAnswer({ behavior: 'plan', approve: false, feedback: 'smaller steps' }), { behavior: 'plan', approve: false, feedback: 'smaller steps' })
  assert.deepEqual(parseMobileAnswer({ behavior: 'answer', selections: [{ indices: [1] }, { indices: [], other: 'green' }] }), { behavior: 'answer', selections: [{ indices: [1] }, { indices: [], other: 'green' }] })
  assert.equal((parseMobileAnswer({ behavior: 'allow', suggestion: 'all' }) as { suggestion?: number } | null)?.suggestion, undefined)
  assert.deepEqual(parseMobileAnswer({ behavior: 'plan', approve: true, mode: 'default' }), { behavior: 'plan', approve: true, mode: 'default' })
  // The looser two count only where the plan's card offered them (see claudeStreamAnswerLine).
  for (const mode of ['auto', 'bypassPermissions']) assert.deepEqual(parseMobileAnswer({ behavior: 'plan', approve: true, mode }), { behavior: 'plan', approve: true, mode })
  for (const mode of ['plan', 'no mode!', 1]) assert.deepEqual(parseMobileAnswer({ behavior: 'plan', approve: true, mode }), { behavior: 'plan', approve: true })
  assert.equal(parseMobileAnswer({ behavior: 'answer', selections: [{ indices: ['x'] }] }), null)
  assert.equal(parseMobileAnswer({ behavior: 'yes' }), null)
  assert.equal(parseMobileAnswer('allow'), null)
})

test('a phone is called what it says of itself, until the person names it', () => {
  const phone = { name: 'Android Chrome' }
  assert.deepEqual(renamedMobileDevice(phone, { own: 'Pixel 8 · Chrome' }), { name: 'Pixel 8 · Chrome' })
  assert.equal(renamedMobileDevice(phone, { own: 'Android Chrome' }), null)
  assert.deepEqual(renamedMobileDevice(phone, { own: 'Pixel 8 · Chrome', given: ' Work  phone ' }), { name: 'Work phone', named: true })
  assert.equal(renamedMobileDevice({ name: 'Work phone', named: true }, { own: 'Pixel 8 · Chrome' }), null)
  assert.deepEqual(renamedMobileDevice({ name: 'Work phone', named: true }, { own: 'Pixel 8 · Chrome', given: '' }), { name: 'Pixel 8 · Chrome' })
  assert.equal(renamedMobileDevice(phone, {}), null)
})

test('a phone is shown the items’ questions, the longest waiting first, with who asked', async () => {
  const { changeItem } = await import('./items.ts')
  const { mobileItemAsks } = await import('./mobile.ts')
  const me = { session: 's-lead' }
  const step = (items: import('./items.ts').Item[], n: number, change: import('./items.ts').ItemChange, now: number) => {
    const r = changeItem(items, n, change, me, { now, working: () => false })
    if (!r.ok) throw new Error(r.error)
    return r.items
  }
  let items = step([], 1, { kind: 'add', title: 'Later' }, 1)
  items = step(items, 2, { kind: 'add', title: 'Sooner' }, 1)
  items = step(items, 3, { kind: 'add', title: 'Not asking' }, 1)
  items = step(items, 1, { kind: 'ask', question: 'B?', choices: ['Yes', 'No'] }, 20)
  items = step(items, 2, { kind: 'ask', question: 'A?', choices: ['Now', 'Later'], recommended: 1, detail: 'Why' }, 10)
  assert.deepEqual(mobileItemAsks(items, (id) => (id === 's-lead' ? 'Lead' : undefined)), [
    { n: 2, title: 'Sooner', question: 'A?', detail: 'Why', choices: ['Now', 'Later'], recommended: 1, by: 's-lead', byTitle: 'Lead', at: 10 },
    { n: 1, title: 'Later', question: 'B?', choices: ['Yes', 'No'], by: 's-lead', byTitle: 'Lead', at: 20 },
  ])
  assert.deepEqual(mobileItemAsks(items, () => undefined)[0]!.byTitle, undefined)
})

test('a phone is sent the items done for the person with the start of how each ended', async () => {
  const { mobileItemDone, mobileItemsDone, MOBILE_DONE_GIST, MOBILE_DONE_LISTED } = await import('./mobile.ts')
  const item = (n: number, result?: string) => ({ n, title: 'Item ' + n, state: 'done' as const, owner: 'person' as const, links: { sessions: [], urls: [] }, log: [], createdAt: n, updatedAt: n, closedAt: n, fromPerson: true as const, doneUnseen: true as const, ...(result ? { result } : {}) })
  const long = 'あ'.repeat(MOBILE_DONE_GIST + 5)
  const { done, rest } = mobileItemsDone([item(2, 'Short'), item(1, long), item(3)])
  assert.deepEqual(done.map((d) => d.n), [1, 2, 3])
  assert.equal([...done[0]!.result!].length, MOBILE_DONE_GIST)
  assert.ok(done[0]!.result!.endsWith('…') && done[0]!.cut)
  assert.deepEqual(done[1], { n: 2, title: 'Item 2', result: 'Short', at: 2 })
  assert.equal(done[2]!.result, undefined)
  assert.deepEqual(rest, [])
  assert.deepEqual(mobileItemDone([item(1, long)], 1, 1), { n: 1, title: 'Item 1', result: long, at: 1 })
  assert.equal(mobileItemDone([item(1, long)], 1, 2), null)
  assert.equal(mobileItemDone([item(1, long)], 2), null)
  const many = mobileItemsDone(Array.from({ length: MOBILE_DONE_LISTED + 3 }, (_, i) => item(i + 1)))
  assert.equal(many.done.length, MOBILE_DONE_LISTED)
  assert.deepEqual(many.rest, [1, 2, 3].map((i) => ({ n: MOBILE_DONE_LISTED + i, at: MOBILE_DONE_LISTED + i })))
})

test('a phone is asked what comes after an item that ended, and whether a merged one is done, while that stands', async () => {
  const { itemOffered, joinItemsMerged, mobileItemsEnded, mobileItemsMerged, mobileItemsOnlyEnded } = await import('./mobileItems.ts')
  const item = (n: number, state: 'planned' | 'active' | 'done', more: Partial<Item> = {}): Item => ({ n, title: 'Item ' + n, state, owner: 'person', links: { sessions: [], urls: [] }, log: [], createdAt: n, updatedAt: n, fromPerson: true, ...more })
  const items = [
    item(1, 'done', { closedAt: 9, result: 'Out' }),
    item(2, 'planned', { after: 1, goal: 'Pictures' }),
    item(3, 'planned', { after: 1, owner: { session: 's-lead' } }),
    item(4, 'planned', { after: 1, later: true }),
    item(5, 'active'),
  ]
  const ended = mobileItemsEnded(items, () => false, (i) => (i.n === 2 ? '/work/app' : undefined))
  assert.deepEqual(ended, [{ n: 1, title: 'Item 1', result: 'Out', at: 9, next: [{ n: 2, title: 'Item 2', goal: 'Pictures', takes: true, folder: '/work/app' }, { n: 3, title: 'Item 3' }] }])
  assert.equal(itemOffered(items, 2)?.item.n, 2)
  assert.equal(itemOffered(items, 4), null, 'left for later')
  assert.equal(itemOffered(items, 5), null)
  assert.deepEqual(mobileItemsOnlyEnded({ ended }).map((e) => e.n), [1])
  assert.deepEqual(mobileItemsOnlyEnded({ ended, done: [{ n: 1 }] }), [], 'in the row of the one done for them')
  const found = [{ n: 5, pullRequests: [{ number: 7, title: 'Search', url: 'https://github.com/example/web/pull/7' }] }]
  assert.deepEqual(mobileItemsMerged(items, found), [{ n: 5, title: 'Item 5', at: 5, pullRequests: found[0]!.pullRequests }])
  assert.deepEqual(mobileItemsMerged([item(5, 'active', { notDoneBy: [found[0]!.pullRequests[0]!.url] })], found), [])
  assert.deepEqual(mobileItemsMerged([item(5, 'done')], found), [])
  // Of two windows, one that has not read a pull request takes nothing away from what the other found.
  const other = { ...found[0]!.pullRequests[0]!, number: 9, url: `${found[0]!.pullRequests[0]!.url}9` }
  assert.deepEqual(joinItemsMerged([found, []]), found)
  assert.deepEqual(joinItemsMerged([[{ n: 5, pullRequests: [other] }], found, found]), [{ n: 5, pullRequests: [other, ...found[0]!.pullRequests] }])
})

test('a phone answers about an item only in the ways there are', async () => {
  const { parseMobileItemAct } = await import('./mobileItems.ts')
  const urls = ['https://github.com/example/web/pull/7']
  assert.deepEqual(parseMobileItemAct({ n: 2, act: 'later', extra: 1 }), { n: 2, act: 'later' })
  assert.deepEqual(parseMobileItemAct({ n: 2, act: 'done', urls }), { n: 2, act: 'done', urls })
  assert.deepEqual(parseMobileItemAct({ n: 2, act: 'done', urls, anyway: true }), { n: 2, act: 'done', urls, anyway: true })
  assert.deepEqual(parseMobileItemAct({ n: 2, act: 'not-yet', urls, anyway: true }), { n: 2, act: 'not-yet', urls })
  for (const bad of [null, {}, { n: 1.5, act: 'later' }, { n: 2, act: 'cancel' }, { n: 2, act: 'done' }, { n: 2, act: 'done', urls: [] }, { n: 2, act: 'done', urls: [1] }]) assert.equal(parseMobileItemAct(bad), null)
  assert.deepEqual(parseMobileStart({ vendor: 'claude', folder: '/work/app', prompt: 'hi', item: 2 }), { vendor: 'claude', folder: '/work/app', prompt: 'hi', item: 2 })
  assert.equal(parseMobileStart({ vendor: 'claude', folder: '/work/app', prompt: 'hi', item: '2' }), null)
  assert.equal(parseMobileStart({ vendor: 'claude', folder: '/work/app', prompt: 'hi', account: 'Second' })?.account, 'Second')
  for (const account of ['', 5, null, 'x'.repeat(101)]) assert.equal(parseMobileStart({ vendor: 'claude', folder: '/work/app', prompt: 'hi', account }), null)
})

test('a phone is told the names of the accounts and which each project had last, never their folders', () => {
  const second = { name: 'Second', folder: '/home/me/.claude-second' }
  const base = { ...createInitialState(), sessions: [{ id: 's1', vendor: 'claude' as const, cwd: '/work/app', title: 'A', createdAt: 1 }, { id: 's2', vendor: 'claude' as const, cwd: '/work/other', title: 'B', createdAt: 2 }] }
  const plain = mobileSnapshot(base, () => 'waiting', 'en')
  assert.ok(plain.start.agents.every((a) => !('accounts' in a)) && plain.start.folders.every((f) => !('accounts' in f)))
  const state = rememberAccount({ ...base, settings: { accounts: { claude: [second] } } }, 'claude', second, '/work/app')
  const { start } = mobileSnapshot(state, () => 'waiting', 'en')
  const mark = accountMark(second)
  assert.deepEqual(start.agents.find((a) => a.id === 'claude')?.accounts, [{ mark, name: 'Second' }])
  assert.deepEqual(start.folders.map((f) => [f.path, f.accounts]).sort(), [['/work/app', { claude: { mark, name: 'Second' } }], ['/work/other', undefined]])
  assert.ok(!JSON.stringify(start).includes('claude-second'))
  assert.deepEqual([mobileStartAccount(state, 'claude', undefined), mobileStartAccount(state, 'claude', mark), mobileStartAccount(state, 'claude', 'Second')], [undefined, second, null])
})

test('the account chosen on a phone stays the one it was shown while the list changes', () => {
  const second = { name: 'Second', folder: 'C:\\Users\\me\\.claude-second' }
  const mark = accountMark(second)
  assert.match(mark, /^[0-9a-f]{16}$/)
  const found = (...claude: { name: string; folder: string }[]) => mobileStartAccount({ ...createInitialState(), settings: { accounts: { claude } } }, 'claude', mark)
  const renamed = { name: 'Work', folder: 'c:/users/me/.claude-second/' }
  assert.equal(found({ name: 'Third', folder: 'C:\\Users\\me\\.claude-third' }, renamed), renamed)
  assert.equal(found({ name: 'Second', folder: 'C:\\Users\\me\\.claude-third' }), null)
  assert.equal(found(), null)
})

test('a file from a phone gets a safe name, and is refused when it is too big or runs when opened', () => {
  assert.equal(mobileFileName('report.pdf'), 'report.pdf')
  assert.equal(mobileFileName('../../etc/passwd'), 'passwd')
  assert.equal(mobileFileName('C:\\Users\\me\\notes.txt'), 'notes.txt')
  assert.equal(mobileFileName('a:b*c?.txt'), 'a_b_c_.txt')
  assert.equal(mobileFileName('.hidden'), 'hidden')
  assert.equal(mobileFileName('...'), 'file')
  assert.equal(mobileFileName(42), 'file')
  assert.ok(mobileFileName(`${'x'.repeat(300)}.csv`).length <= 84)
  assert.equal(mobileFileProblem('data.csv', 1000), null)
  assert.equal(mobileFileProblem('data.csv', MOBILE_FILE_BYTES + 1), 'big')
  assert.equal(mobileFileProblem('Setup.EXE', 10), 'type')
  assert.equal(mobileFileProblem('run.cmd', 10), 'type')
  for (const name of ['a.vbs', 'a.VBE', 'a.js', 'a.jse', 'a.wsf', 'a.wsh', 'a.hta', 'a.ps1', 'a.cpl', 'a.msc', 'a.reg', 'a.jar', 'a.url', 'a.scf', 'a.appref-ms', 'a.msix', 'a.appx', 'a.application', 'a.settingcontent-ms']) assert.equal(mobileFileProblem(name, 10), 'type', name)
  assert.equal(mobileFileProblem('notes.json', 10), null)
  assert.equal(mobileFileProblem(undefined, 10), 'type')
})

test('the phone names each session\'s project: a worktree under its repository, the same name told apart by its parent folder', () => {
  let state: AppState = createInitialState()
  state = addSession(state, { vendor: 'claude', cwd: '/work/app', title: 'One' }).state
  state = addSession(state, { vendor: 'claude', cwd: '/work/app', title: 'Two' }).state
  state = addSession(state, { vendor: 'codex', cwd: '/old/app', title: 'Three' }).state
  state = addSession(state, { vendor: 'codex', cwd: '/work/api', title: 'Four' }).state
  const named = (title: string) => mobileSnapshot(state, () => 'running', 'en').sessions.find((s) => s.title === title)
  assert.equal(named('One')?.project, named('Two')?.project)
  assert.notEqual(named('One')?.project, named('Three')?.project)
  assert.equal(named('One')?.projectName, 'work/app')
  assert.equal(named('Three')?.projectName, 'old/app')
  assert.equal(named('Four')?.projectName, 'api')
})

test('a project opened through a link and directly is one on the phone, named as in the sidebar', () => {
  let state: AppState = createInitialState()
  for (const [title, cwd] of [['One', '/home/me/shop'], ['Two', '/data/shop'], ['Three', '/old/shop']] as const) state = addSession(state, { vendor: 'claude', cwd, title }).state
  // The one that names the project was put away: it still does. The newest is worked in last.
  state = { ...state, sessions: state.sessions.map((s, i) => ({ ...s, createdAt: i + 1, lastActiveAt: i + 1 })) }
  const list = (now: AppState, of?: (folder: string) => string | undefined) => phoneProjectGroups(mobileSnapshot(now, () => 'running', 'en', undefined, of && { of, platform: 'linux' }).sessions)?.map((g) => [g.name, g.sessions.map((s) => s.title)])
  const places: Record<string, string> = { '/home/me/shop': '/data/shop', '/data/shop': '/data/shop', '/old/shop': '/old/shop' }
  assert.deepEqual(list(state, (f) => places[f]), [['old/shop', ['Three']], ['me/shop', ['Two', 'One']]])
  const away = { ...state, sessions: state.sessions.map((s) => (s.title === 'One' ? { ...s, archived: true as const } : s)) }
  assert.deepEqual(list(away, (f) => places[f]), [['old/shop', ['Three']], ['me/shop', ['Two']]])
  // Not known (yet): each path is its own, as before.
  assert.equal(list(state, () => undefined)?.length, 3)
  assert.equal(list(state)?.length, 3)
  // The folders a session may be started in stay the paths they were opened by.
  const start = mobileSnapshot(state, () => 'running', 'en', undefined, { of: (f) => places[f], platform: 'linux' }).start.folders.map((f) => f.path)
  assert.deepEqual([...start].sort(), ['/data/shop', '/home/me/shop', '/old/shop'])
})

test('the phone lists by project only when there are several, with the sessions in the order they come', () => {
  let state: AppState = createInitialState()
  state = addSession(state, { vendor: 'claude', cwd: '/work/app', title: 'One' }).state
  state = addSession(state, { vendor: 'claude', cwd: '/work/app', title: 'Two' }).state
  assert.equal(phoneProjectGroups(mobileSnapshot(state, () => 'running', 'en').sessions), null)
  state = addSession(state, { vendor: 'codex', cwd: '/work/api', title: 'Three' }).state
  const sessions = mobileSnapshot(state, () => 'running', 'en').sessions
  const groups = phoneProjectGroups(sessions)
  assert.deepEqual(groups?.map((g) => [g.name, g.sessions.length]).sort(), [['api', 1], ['app', 2]])
  // An older app does not say the project: the list stays flat.
  assert.equal(phoneProjectGroups(sessions.map(({ project: _p, projectName: _n, ...rest }) => rest)), null)
})

test('a phone may ask for a new worktree, and nothing else of the kind', () => {
  assert.deepEqual(parseMobileStart({ vendor: 'claude', folder: '/work/app', prompt: 'hi', worktree: true }), { vendor: 'claude', folder: '/work/app', prompt: 'hi', worktree: true })
  assert.deepEqual(parseMobileStart({ vendor: 'claude', folder: '/work/app', prompt: 'hi', worktree: 'yes' }), { vendor: 'claude', folder: '/work/app', prompt: 'hi' })
  assert.deepEqual(parseMobileStart({ vendor: 'claude', folder: '/work/app', prompt: 'hi', branch: 'x', path: '/etc' }), { vendor: 'claude', folder: '/work/app', prompt: 'hi' })
})

test('a phone may choose the model, effort, permission mode and the branch of its worktree, and is refused what is not one', () => {
  const asked = { vendor: 'claude', folder: '/work/app', prompt: 'hi' }
  const launch = { model: 'opus[1m]', effort: 'high', permission: 'plan' }
  assert.deepEqual(parseMobileStart({ ...asked, worktree: true, from: 'origin/next', launch }), { ...asked, worktree: true, from: 'origin/next', launch })
  assert.deepEqual(parseMobileStart({ ...asked, launch: { model: 'opus', speed: 'priority', args: ['--x'] } }), { ...asked, launch: { model: 'opus' } })
  assert.deepEqual(parseMobileStart({ ...asked, from: 'next', launch: {} }), asked, 'a branch only with a worktree')
  // Never started with less than was asked: a mode dropped in silence could be a looser one.
  for (const bad of [{ permission: '--x' }, { permission: 1 }, { model: 'a b' }, { effort: '' }, null, 'plan']) assert.equal(parseMobileStart({ ...asked, launch: bad }), null)
  for (const from of ['--upload-pack=x', '../x', 'a b', '', 3]) assert.equal(parseMobileStart({ ...asked, worktree: true, from }), null)
})
