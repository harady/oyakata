import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  accountEnv,
  accountFolders,
  accountOfFolder,
  addStartedSession,
  cleanAccounts,
  createInitialState,
  forkClaudeChat,
  lastAccount,
  openDraft,
  parseState,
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

test('keeps only accounts with a name and a full folder path, each once', () => {
  assert.deepEqual(cleanAccounts([work, { name: ' Home\n', folder: ' /home/me/.claude-home ' }, { name: 'Again', folder: 'c:/users/me/.claude-work/' }, { name: 'Work', folder: '/other' }]), [work, home])
  for (const folder of ['', 'relative', '~/.claude', '/', 'C:\\', '\\\\server\\share', '//server/share', '/a\nb']) assert.deepEqual(cleanAccounts([{ name: 'x', folder }]), [], folder)
  assert.deepEqual(cleanAccounts([{ name: ' ', folder: '/a' }, null, 'x']), [])
})

test("an account's sessions start with its folder, over a variable set by hand; others are unchanged", () => {
  const { settings } = setVendorEnv(withWork(), 'claude', 'CLAUDE_CONFIG_DIR=/by/hand\nA=1')
  assert.deepEqual(vendorEnv(settings, 'claude', work), { CLAUDE_CONFIG_DIR: work.folder, A: '1' })
  assert.deepEqual(vendorEnv(settings, 'claude'), { CLAUDE_CONFIG_DIR: '/by/hand', A: '1' })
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
  state = rememberAccount(startDraft(state, 'd'), 'claude', work)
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
  assert.equal(rememberAccount(state, 'claude', undefined).settings?.lastAccounts, undefined)
})

test('accounts are kept across a restart, and older or odd state is read as without', () => {
  let state = openDraft(withWork(), { vendor: 'claude', cwd: '/p' }, 'd').state
  state = rememberAccount(startDraft(updateDraft(state, 'd', { account: home }), 'd'), 'claude', home)
  const read = parseState(JSON.parse(JSON.stringify(state)))!
  assert.deepEqual(read.sessions[0]!.account, home)
  assert.deepEqual(read.settings?.accounts, { claude: [work, home] })
  assert.deepEqual(read.settings?.lastAccounts, { claude: home.folder })
  const odd = JSON.parse(JSON.stringify(state)) as { sessions: { vendor: string; account: unknown }[]; settings: unknown }
  odd.settings = { accounts: { grok: [work], claude: 'x' }, lastAccounts: { shell: '/a', claude: 3 } }
  odd.sessions[0]!.account = { name: 'x', folder: 'not full' }
  const clean = parseState(odd)!
  assert.equal(clean.settings?.accounts, undefined)
  assert.equal(clean.settings?.lastAccounts, undefined)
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
  assert.equal(started('claude', 'ssh://dev-box/p'), undefined, 'another machine has its own')
  const past = { vendor: 'claude' as const, id: id.replace(/1/g, '2'), cwd: '/p', title: 't' }
  assert.deepEqual(resumePastConversation(state, { ...past, accountFolder: home.folder })!.session.account, home)
  assert.equal(resumePastConversation(state, past)!.session.account, undefined)
  assert.deepEqual(accountOfFolder(undefined, 'codex', '/x/.codex-two'), { name: '.codex-two', folder: '/x/.codex-two' }, 'one no longer in the settings goes by its folder')
})
