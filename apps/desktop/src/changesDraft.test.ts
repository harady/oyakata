// What an agent is given to draft a commit message or a pull request from. Git is real, in a
// folder made for the test; the agent is a stand-in that keeps the prompt and what it is started with.

import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { spawnSyncHidden } from './shared/hiddenChild.ts'

const agent = { prompt: '', env: {} as Record<string, string>, session: { vendor: 'claude' } as { vendor: string; account?: { name: string; folder: string } } }
;(globalThis as { draftAgent?: unknown }).draftAgent = agent
for (const name of ['TEAM', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME']) delete process.env[name]
loadAsBuilt({
  './appState': `export const savedSettings = () => ({ agentEnv: { claude: 'TEAM=web' } }); export const sessionById = () => globalThis.draftAgent.session`,
  './folderTrust': `export const folderTrusted = async () => true, repositoryTrusted = async () => true, TRUST_FIRST = ''`,
  './draftAgent': `export const askAgentOnce = async (_agent, prompt, _cwd, run) => { const { TEAM, CLAUDE_CONFIG_DIR, CODEX_HOME } = run.env; Object.assign(globalThis.draftAgent, { prompt, env: JSON.parse(JSON.stringify({ TEAM, CLAUDE_CONFIG_DIR, CODEX_HOME })) }); return { ok: true, text: 'A title\\n\\nA body' } }
    export const DRAFT_AGENTS = { claude: 'Claude Code' }, isDraftAgent = () => true`,
  './pullRequests': `export const createGitHubRepository = 0, repositoryOwner = 0, createGitHubPullRequest = 0, openPullRequest = async () => null, knownWithoutPullRequest = () => true, notePullRequest = 0
    export const prepareGitHubPullRequest = async (_root, repository, branch, head) => ({ ok: true, draft: { login: 'me', base: 'main', repository, branch, head, title: branch, body: '' } })`,
})
const { setSessionFolders } = await import('./main/changes.ts')
const { hash, inCheckout, previewChangesPullRequest, snapshot } = await import('./main/changePublish.ts')
const { draftChangesText } = await import('./main/changesDraft.ts')

const base = mkdtempSync(join(tmpdir(), 'oyakata-changes-draft-'))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5 }))

function repository(name: string) {
  const root = join(base, name)
  mkdirSync(root)
  const git = (...args: string[]) => {
    const done = spawnSyncHidden('git', args, { cwd: root, encoding: 'utf8' })
    assert.equal(done.status, 0, args.join(' ') + String(done.stderr))
  }
  git('init', '-q', '-b', 'main')
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['core.autocrlf', 'false']] as const) git('config', key, value)
  const stage = (file: string, text = file) => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
    git('add', '--', file)
  }
  setSessionFolders([root])
  const draft = async (kind: 'commit' | 'pr') => {
    agent.prompt = ''
    const state = await inCheckout(root, async (repo) => ({ ok: true as const, state: await snapshot(repo) }))
    assert.ok(state.ok && state.state)
    const { revision, index } = state.state
    const answer = await draftChangesText(root, kind === 'commit' ? hash(revision, index!.fingerprint) : revision, kind, 's', 'main')
    assert.equal(answer.ok, true, JSON.stringify(answer))
    return agent.prompt
  }
  /** The description a new pull request starts with. */
  const body = async () => {
    const state = await inCheckout(root, async (repo) => ({ ok: true as const, state: await snapshot(repo) }))
    assert.ok(state.ok && state.state)
    const made = await previewChangesPullRequest(root, state.state.revision)
    assert.ok(made.ok, JSON.stringify(made))
    return made.draft.body
  }
  return { git, stage, draft, body }
}

test('a commit message is drafted with the latest subjects of the repository, and without any before the first commit', async () => {
  const at = repository('commit')
  at.stage('a.txt')
  assert.doesNotMatch(await at.draft('commit'), /Latest commits/)
  for (let i = 1; i <= 12; i++) at.git('commit', '-q', '--allow-empty', '-m', `feat(api): step ${i}`, '-m', 'Not a subject')
  at.stage('b.txt')
  const prompt = await at.draft('commit')
  assert.match(prompt, /Latest commits of the repository:\n- feat\(api\): step 12\n/)
  assert.match(prompt, /- feat\(api\): step 3\n/)
  assert.doesNotMatch(prompt, /step 2\n|Not a subject/)
})

test('a pull request is drafted by the template on the base branch, not by one in the folder', async () => {
  const at = repository('pull')
  at.stage('.github/PULL_REQUEST_TEMPLATE.md', '## Why\n\n- [ ] Tested\n')
  at.stage('docs/pull_request_template.md', '## Other\n')
  at.git('commit', '-q', '-m', 'Start')
  at.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  at.git('switch', '-q', '-c', 'feature/next')
  at.stage('.github/PULL_REQUEST_TEMPLATE.md', '## Changed here\n')
  at.git('commit', '-q', '-m', 'Next')
  const prompt = await at.draft('pr')
  assert.match(prompt, /<template>\n## Why\n\n- \[ \] Tested\n<\/template>/)
  assert.match(prompt, /- Next\n/)
  // Written by hand, it starts with the same template.
  at.git('remote', 'add', 'origin', 'https://github.com/example/app.git')
  assert.equal(await at.body(), '## Why\n\n- [ ] Tested\n')
  at.git('update-ref', '-d', 'refs/remotes/origin/main')
  assert.equal(await at.body(), '')
})

test("a draft is asked of the session's account, with the variables set for its agent", async () => {
  const at = repository('account')
  at.stage('a.txt')
  await at.draft('commit')
  assert.deepEqual(agent.env, { TEAM: 'web' })
  const folder = join(base, 'second')
  mkdirSync(folder)
  agent.session = { vendor: 'claude', account: { name: 'Second', folder } }
  await at.draft('commit')
  assert.deepEqual(agent.env, { TEAM: 'web', CLAUDE_CONFIG_DIR: folder })
  at.git('commit', '-q', '-m', 'Start')
  at.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  at.git('switch', '-q', '-c', 'feature/next')
  at.stage('b.txt')
  at.git('commit', '-q', '-m', 'Next')
  agent.session = { vendor: 'codex', account: { name: 'Second', folder } }
  await at.draft('pr')
  assert.deepEqual(agent.env, { CODEX_HOME: folder })
})

test("with the folder of the session's account gone, no agent is asked", async () => {
  const at = repository('gone')
  at.stage('a.txt')
  agent.session = { vendor: 'claude', account: { name: 'Gone', folder: join(base, 'not-there') } }
  await assert.rejects(at.draft('commit'), /Claude Code is not signed in\./)
  assert.equal(agent.prompt, '')
  agent.session = { vendor: 'claude' }
})

test('a repository with no template is asked for a short description', async () => {
  const at = repository('plain')
  at.stage('a.txt')
  at.git('commit', '-q', '-m', 'Start')
  at.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  at.git('switch', '-q', '-c', 'feature/next')
  at.stage('b.txt')
  at.git('commit', '-q', '-m', 'Next')
  const prompt = await at.draft('pr')
  assert.doesNotMatch(prompt, /template/)
  assert.match(prompt, /a short description of what changed and why/)
})
