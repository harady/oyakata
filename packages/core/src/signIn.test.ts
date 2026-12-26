import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseClaudeHookPayload, signInAfter, signInCommand, signInNews, signedInShown, onlyRan, type SignInNeeds } from './index.ts'

test('a turn that failed on the sign-in is told apart from other failures', () => {
  const hook = (body: object) => signInNews(parseClaudeHookPayload(null, body)!)
  assert.equal(hook({ hook_event_name: 'StopFailure', error: 'authentication_failed' }), 'failed')
  assert.equal(hook({ hook_event_name: 'StopFailure', error: 'rate_limit' }), null)
  assert.equal(hook({ hook_event_name: 'StopFailure' }), null)
  assert.equal(hook({ hook_event_name: 'Stop' }), 'worked')
  assert.equal(hook({ hook_event_name: 'UserPromptSubmit' }), 'tried-again')
  assert.equal(hook({ hook_event_name: 'PreToolUse' }), null)
})

test('one sign-in serves all of an agent’s sessions', () => {
  let all: SignInNeeds = {}
  const states = () => Object.fromEntries(Object.entries(all).map(([id, s]) => [id, s.state]))
  const told = (id: string, news: Parameters<typeof signInAfter>[2], vendor: 'claude' | 'codex' = 'claude') => (all = signInAfter(all, { id, vendor, cwd: '/project' }, news))
  // Nothing to say: the same object, however often a session works.
  const empty = all
  assert.equal(told('a', 'worked'), empty)
  told('a', 'failed')
  told('b', 'failed')
  told('c', 'failed', 'codex')
  told('a', 'signing-in')
  assert.deepEqual(states(), { a: 'signing-in', b: 'expired', c: 'expired' })
  // Signed in: both of Claude's may go on, Codex's still waits for its own.
  told('a', 'signed-in')
  assert.deepEqual(states(), { a: 'signed-in', b: 'signed-in', c: 'expired' })
  told('a', 'worked')
  told('b', 'tried-again')
  assert.deepEqual(states(), { c: 'expired' })
  // Signed in elsewhere: seen when another session of the agent works.
  told('d', 'worked', 'codex')
  assert.deepEqual(states(), { c: 'signed-in' })
  // Writing to one does not say the others are signed in.
  told('c', 'failed', 'codex')
  told('d', 'tried-again', 'codex')
  assert.deepEqual(states(), { c: 'expired' })
})

for (const vendor of ['claude', 'codex'] as const) {
  test(`${vendor} sign-in notices follow the account and machine of the session`, () => {
    const a = { id: 'a', vendor, cwd: '/work', account: { name: 'One', folder: '/one' } }
    const b = { ...a, id: 'b', account: { name: 'Two', folder: '/two' } }
    const local = { id: 'local', vendor, cwd: '/work' }
    const remote = { ...local, id: 'remote', cwd: 'ssh://box/work' }
    let all = signInAfter({}, a, 'failed')
    all = signInAfter(all, b, 'worked')
    assert.equal(all.a?.state, 'expired')
    all = signInAfter(all, { ...a, id: 'other', cwd: '/other' }, 'worked')
    assert.equal(all.a?.state, 'signed-in')
    all = signInAfter(all, b, 'failed')
    assert.equal(all.a?.state, 'signed-in')
    assert.equal(all.b?.state, 'expired')
    all = signInAfter(all, local, 'failed')
    all = signInAfter(all, remote, 'worked')
    assert.equal(all.local?.state, 'expired')
    all = signInAfter(all, remote, 'signing-in')
    all = signInAfter(all, local, 'signed-in')
    assert.equal(all.remote?.state, 'signing-in')
    assert.equal(all.b?.state, 'expired')
    all = signInAfter(all, { ...remote, id: 'elsewhere', cwd: 'ssh://other/work' }, 'signed-in')
    assert.equal(all.remote?.state, 'signing-in')
    all = signInAfter(all, { ...remote, id: 'there', cwd: 'ssh://Box/other' }, 'signed-in')
    assert.equal(all.remote?.state, 'signed-in')
  })
}

test('each agent signs in with its own command, and says when it went through', () => {
  assert.equal(signInCommand('claude', 'claude'), 'claude auth login')
  assert.equal(signInCommand('codex', '"C:\\tools\\codex.cmd"'), '"C:\\tools\\codex.cmd" login')
  assert.equal(signInCommand('shell', ''), null)
  assert.equal(signedInShown(['  Login successful. Press Enter to continue…', 'Successfully logged in', 'Login interrupted']), 2)
})

test('a sign-in shell has only run the sign-in while the same bare prompt ends it', () => {
  const run = ['PS C:\\Users\\me> claude auth login', 'Opening the browser…', 'Login successful.', '', 'PS C:\\Users\\me>']
  assert.equal(onlyRan(run, 'claude auth login'), true)
  assert.equal(onlyRan(['me@mac ~ % codex login', 'Successfully logged in', 'me@mac ~ % '], 'codex login'), true)
  // Still running, another command run or typed, an empty Enter, a cleared screen, a changed prompt.
  assert.equal(onlyRan(run.slice(0, 3), 'claude auth login'), false)
  assert.equal(onlyRan([...run, 'PS C:\\Users\\me> ls', 'PS C:\\Users\\me>'], 'claude auth login'), false)
  assert.equal(onlyRan([...run.slice(0, 4), 'PS C:\\Users\\me> git status', 'clean', 'PS C:\\Users\\me>'], 'claude auth login'), false)
  assert.equal(onlyRan([...run.slice(0, 4), 'PS C:\\Users\\me> npm run dev'], 'claude auth login'), false)
  assert.equal(onlyRan([...run, 'PS C:\\Users\\me>'], 'claude auth login'), false)
  assert.equal(onlyRan(['PS C:\\Users\\me>'], 'claude auth login'), false)
  assert.equal(onlyRan(['12:00 $ codex login', 'done', '12:01 $'], 'codex login'), false)
  assert.equal(onlyRan(['claude auth login', 'Login successful.'], 'claude auth login'), false)
})
