import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  accountComingBack,
  accountEnv,
  accountFolders,
  accountOfFolder,
  accountSaid,
  accountStartedBy,
  addStartedSession,
  cleanAccounts,
  createInitialState,
  forkClaudeChat,
  lastAccount,
  offeredAccount,
  openDraft,
  parseState,
  projectAccount,
  rememberAccount,
  resumePastConversation,
  setVendorAccounts,
  setVendorEnv,
  startDraft,
  updateDraft,
  vendorEnv,
  vendorStart,
  type AppState,
  type Session,
} from './index.ts'

const work = { name: 'Work', folder: 'C:\\Users\\me\\.claude-work' }
const home = { name: 'Home', folder: '/home/me/.claude-home' }
const withWork = (): AppState => setVendorAccounts(createInitialState(), 'claude', [work, home])

test("an agent started for a session has that session's account, or for another agent the one last chosen in the project", () => {
  const state = rememberAccount(withWork(), 'claude', home, '/dev/shop')
  const by = { vendor: 'claude' as const, account: work }
  assert.deepEqual(accountStartedBy(state, by, 'claude', '/dev/shop'), work)
  assert.equal(accountStartedBy(state, { vendor: 'claude' }, 'claude', '/dev/shop'), undefined, "the usual one is the session's too")
  assert.deepEqual(accountStartedBy(state, { vendor: 'codex', account: work }, 'claude', '/dev/shop'), home)
  assert.equal(accountStartedBy(state, { vendor: 'codex' }, 'claude', '/dev/other'), undefined, 'the usual one where none was chosen')
  assert.equal(accountStartedBy(state, by, 'claude', 'ssh://box/dev/shop'), undefined, 'another machine has its own')
  assert.equal(accountStartedBy(state, by, 'grok', '/dev/shop'), undefined)
})

test('a conversation back from another machine goes on with the account it had, else with the one last chosen in the project', () => {
  const state = rememberAccount(withWork(), 'claude', home, '/dev/shop')
  const back = (account: { name: string; folder: string } | null | undefined, folder = '/dev/shop') =>
    accountComingBack(state, { vendor: 'claude', movedFrom: { cwd: '/dev/shop', commit: 'a'.repeat(40), ...(account !== undefined ? { account } : {}) } }, folder)
  assert.deepEqual(back({ name: 'As it was called', folder: work.folder }), work, 'by its folder, with its name now')
  assert.equal(back(null), undefined, 'the usual one is one it had too')
  assert.deepEqual(back(undefined), home, 'not known')
  assert.deepEqual(back({ name: 'Old', folder: '/home/me/.claude-old' }), home, 'no longer in the settings')
  assert.equal(back(undefined, '/dev/other'), undefined, 'the usual one where none was chosen')
  assert.deepEqual(accountComingBack(state, { vendor: 'claude' }, '/dev/shop'), home)
  assert.equal(accountComingBack(state, { vendor: 'codex', movedFrom: { cwd: '/dev/shop', commit: 'a'.repeat(40), account: work } }, '/dev/shop'), undefined, "another agent's is not taken")
  assert.equal(back(work, 'ssh://box/dev/shop'), undefined, 'another machine has its own')
})

test('keeps only accounts with a name and a full folder path, each once', () => {
  assert.deepEqual(cleanAccounts([work, { name: ' Home\n', folder: ' /home/me/.claude-home ' }, { name: 'Again', folder: 'c:/users/me/.claude-work/' }, { name: 'Work', folder: '/other' }]), [work, home])
  for (const folder of ['', 'relative', '~/.claude', '/', 'C:\\', '\\\\server\\share', '//server/share', '/a\nb']) assert.deepEqual(cleanAccounts([{ name: 'x', folder }]), [], folder)
  assert.deepEqual(cleanAccounts([{ name: ' ', folder: '/a' }, null, 'x']), [])
})

test("an account's sessions start with its folder, over a variable set by hand; others are unchanged", () => {
  const { settings } = setVendorEnv(withWork(), 'claude', 'CLAUDE_CONFIG_DIR=/by/hand\nA=1')
  assert.deepEqual(vendorEnv(settings, 'claude', work), { CLAUDE_CONFIG_DIR: work.folder, A: '1' })
  assert.deepEqual(vendorEnv(settings, 'claude', null), { CLAUDE_CONFIG_DIR: '/by/hand', A: '1' })
  // On another machine, that machine's own command and account: nothing set here goes there.
  const own = { ...settings, commands: { claude: 'C:\\Tools\\claude.exe' } }
  assert.deepEqual(vendorStart(own, { vendor: 'claude', cwd: '/work/app', account: work }), { command: 'C:\\Tools\\claude.exe', env: { CLAUDE_CONFIG_DIR: work.folder, A: '1' } })
  assert.deepEqual(vendorStart(own, { vendor: 'claude', cwd: 'ssh://dev-box/work/app', account: work }), { command: 'claude', env: {} })
  assert.deepEqual(accountEnv('codex', '/c'), { CODEX_HOME: '/c' })
  assert.deepEqual(accountEnv('grok', '/c'), {})
})

test('a new session starts with the account last used for its agent, until it is taken out of the settings', () => {
  let state = openDraft(withWork(), { vendor: 'claude', cwd: '/p' }, 'd').state
  const draft = () => state.sessions.find((s) => s.id === 'd')!
  assert.equal(draft().account, undefined)
  state = updateDraft(state, 'd', { account: work })
  assert.deepEqual(draft().account, work)
  state = rememberAccount(startDraft(state, 'd'), 'claude', work, '/p')
  assert.deepEqual(draft().account, work, 'kept once started')
  assert.deepEqual(openDraft(state, { vendor: 'claude', cwd: '/p' }, 'e').session.account, work)
  // Another agent on the page takes its own last account, and back again.
  const other = updateDraft(openDraft(state, { vendor: 'claude', cwd: '/p' }, 'e').state, 'e', { vendor: 'codex' })
  assert.equal(other.sessions.find((s) => s.id === 'e')!.account, undefined)
  assert.deepEqual(updateDraft(other, 'e', { vendor: 'claude' }).sessions.find((s) => s.id === 'e')!.account, work)
  const without = setVendorAccounts(state, 'claude', [])
  assert.equal(without.settings?.accounts, undefined)
  assert.equal(lastAccount(without.settings, 'claude'), undefined)
  assert.deepEqual(accountFolders(without), { claude: [work.folder], codex: [] }, 'its session keeps its conversations findable')
  assert.equal(rememberAccount(state, 'claude', undefined, '/p').settings?.lastAccounts, undefined)
})

test('a folder on another machine is offered none, keeps none and changes no choice made here', () => {
  const state = rememberAccount(withWork(), 'claude', work, '/dev/shop')
  const far = 'ssh://box/srv/app'
  assert.equal(offeredAccount(state, 'claude', far), undefined)
  const here = openDraft(state, { vendor: 'claude', cwd: '/dev/shop' }, 'd').state
  const of = (s: AppState) => s.sessions.find((x) => x.id === 'd')!.account
  const picked = updateDraft(here, 'd', { account: home })
  const gone = updateDraft(picked, 'd', { cwd: far })
  assert.equal(of(gone), undefined, 'also one picked on the page')
  assert.deepEqual(of(updateDraft(gone, 'd', { cwd: '/dev/shop' })), work, "back here, the project's")
  assert.equal(rememberAccount(state, 'claude', undefined, far), state)
  const saved = { ...state, sessions: [{ id: 's', vendor: 'claude' as const, cwd: far, title: 's', createdAt: 1, account: work }] }
  assert.equal(parseState(JSON.parse(JSON.stringify(saved)))!.sessions[0]!.account, undefined)
})

test('the answer to a command names the account once an agent has more than one', () => {
  const { settings } = withWork()
  assert.equal(accountSaid(settings, 'claude', work, '/dev/shop'), 'account Work')
  assert.equal(accountSaid(settings, 'claude', undefined, '/dev/shop'), 'default account')
  assert.equal(accountSaid(settings, 'codex', undefined, '/dev/shop'), undefined)
  assert.equal(accountSaid(settings, 'claude', undefined, 'ssh://box/srv/app'), undefined)
})

test('each project is offered the account last chosen in it, the usual one too', () => {
  let state = rememberAccount(rememberAccount(withWork(), 'claude', work, 'C:\\dev\\shop'), 'claude', undefined, '/dev/hobby')
  const offered = (cwd: string) => openDraft(state, { vendor: 'claude', cwd }, 'n').session.account
  assert.deepEqual(offered('c:/dev/shop/'), work, 'however the folder is written')
  assert.equal(offered('/dev/hobby'), undefined)
  state = rememberAccount(state, 'claude', home, '/dev/third')
  assert.deepEqual(offered('c:/dev/shop'), work, 'a choice made in another project does not reach it')
  assert.equal(offered('/dev/hobby'), undefined)
  assert.deepEqual(offered('/dev/new'), home, 'a project with none gets the last one chosen anywhere')
  assert.equal(projectAccount(state, 'claude', '/dev/new'), undefined)
  assert.equal(projectAccount(state, 'claude', '/dev/hobby'), null)
  assert.equal(projectAccount(state, 'codex', '/dev/hobby'), undefined, 'each agent has its own')
  // Read back, the usual account is still what was chosen there.
  assert.equal(projectAccount(parseState(JSON.parse(JSON.stringify(state)))!, 'claude', '/dev/hobby'), null)
  // One no longer in the settings is not brought back.
  assert.deepEqual(offeredAccount(setVendorAccounts(state, 'claude', [home]), 'claude', 'C:\\dev\\shop'), home)
  assert.equal(rememberAccount(createInitialState(), 'claude', undefined, '/p').settings?.rememberedAccounts, undefined, 'nothing is kept where there is no other account')
  assert.equal(rememberAccount(state, 'claude', work, 'ssh://dev-box/p').settings?.rememberedAccounts?.['ssh://dev-box/p'], undefined, 'another machine has its own')
})

test("a worktree is offered its repository's account, and a choice made in it counts for the repository", () => {
  const tree: Session = { id: 't', vendor: 'claude', cwd: '/elsewhere/fix', title: 't', createdAt: 1, worktree: { root: '/dev/shop', path: '/elsewhere/fix', branch: 'fix' } }
  let state: AppState = { ...withWork(), sessions: [tree] }
  state = rememberAccount(rememberAccount(state, 'claude', work, '/dev/shop'), 'claude', home, '/other')
  assert.deepEqual(offeredAccount(state, 'claude', '/elsewhere/fix'), work)
  assert.deepEqual(offeredAccount(state, 'claude', '/dev/shop/.claude/worktrees/new-one'), work, 'also one no session runs in')
  assert.deepEqual(offeredAccount(rememberAccount(state, 'claude', undefined, '/elsewhere/fix'), 'claude', '/dev/shop'), undefined)
})

test("another folder on the page brings its own account, unless one was picked there", () => {
  const known = rememberAccount(rememberAccount(withWork(), 'claude', work, '/shop'), 'claude', undefined, '/hobby')
  const page = openDraft(known, { vendor: 'claude', cwd: '/shop' }, 'd').state
  const account = (s: AppState) => s.sessions.find((x) => x.id === 'd')!.account
  assert.deepEqual(account(page), work)
  assert.equal(account(updateDraft(page, 'd', { cwd: '/hobby' })), undefined)
  assert.deepEqual(account(updateDraft(updateDraft(page, 'd', { cwd: '/hobby' }), 'd', { cwd: '/shop' })), work)
  const picked = updateDraft(page, 'd', { account: home })
  assert.deepEqual(account(updateDraft(picked, 'd', { cwd: '/hobby' })), home)
  assert.deepEqual(account(updateDraft(picked, 'd', { useWorktree: true })), home)
})

test('accounts are kept across a restart, and older or odd state is read as without', () => {
  let state = openDraft(withWork(), { vendor: 'claude', cwd: '/p' }, 'd').state
  state = rememberAccount(startDraft(updateDraft(state, 'd', { account: home }), 'd'), 'claude', home, '/p')
  const read = parseState(JSON.parse(JSON.stringify(state)))!
  assert.deepEqual(read.sessions[0]!.account, home)
  assert.deepEqual(read.settings?.accounts, { claude: [work, home] })
  assert.deepEqual(read.settings?.lastAccounts, { claude: home.folder })
  assert.deepEqual(read.settings?.rememberedAccounts, { '/p': { claude: home.folder } })
  const odd = JSON.parse(JSON.stringify(state)) as { sessions: { vendor: string; account: unknown }[]; settings: unknown }
  odd.settings = { accounts: { grok: [work], claude: 'x' }, lastAccounts: { shell: '/a', claude: 3 }, rememberedAccounts: { '/p': { claude: 3, grok: '/a' }, '/q': 'x' } }
  odd.sessions[0]!.account = { name: 'x', folder: 'not full' }
  const clean = parseState(odd)!
  assert.equal(clean.settings?.accounts, undefined)
  assert.equal(clean.settings?.lastAccounts, undefined)
  assert.equal(clean.settings?.rememberedAccounts, undefined)
  assert.equal(clean.sessions[0]!.account, undefined)
})

test('a copy, a session started by another of its agent, and a past conversation stay with their account', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const from: Session = { id: 'a', vendor: 'claude', cwd: '/p', title: 'a', createdAt: 1, chatOnly: true, view: 'chat', vendorSessionId: id, account: work }
  const state: AppState = { ...withWork(), sessions: [from] }
  assert.deepEqual(forkClaudeChat(state, 'a', 'copy', 'b')!.session.account, work)
  const started = (vendor: 'claude' | 'codex', cwd = '/p') => addStartedSession(state, 'a', { id: 'n', vendor, cwd, now: 1 }).session.account
  assert.deepEqual(started('claude'), work)
  assert.equal(started('codex'), undefined)
  const other = { name: 'Other', folder: '/home/me/.codex-other' }
  const given = (vendor: 'claude' | 'codex', cwd = '/p') => addStartedSession(state, 'a', { id: 'n', vendor, cwd, now: 1, account: other }).session.account
  assert.deepEqual(given('codex'), other, 'another agent has the one given for it')
  assert.deepEqual(given('claude'), work, 'the same agent stays with its caller')
  assert.equal(given('codex', 'ssh://dev-box/p'), undefined)
  assert.equal(started('claude', 'ssh://dev-box/p'), undefined, 'another machine has its own')
  const past = { vendor: 'claude' as const, id: id.replace(/1/g, '2'), cwd: '/p', title: 't' }
  assert.deepEqual(resumePastConversation(state, { ...past, accountFolder: home.folder })!.session.account, home)
  assert.equal(resumePastConversation(state, past)!.session.account, undefined)
  assert.deepEqual(accountOfFolder(undefined, 'codex', '/x/.codex-two'), { name: '.codex-two', folder: '/x/.codex-two' }, 'one no longer in the settings goes by its folder')
})
