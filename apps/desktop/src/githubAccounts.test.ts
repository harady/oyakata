import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accountsSignedIn, githubAccounts, repositoryNotSeen } from './main/githubAccounts.ts'

const STATUS = `github.com
  ✓ Logged in to github.com account personal (keyring)
  - Active account: true
  - Token: gho_****

  ✓ Logged in to github.com account work-1 (keyring)
  - Active account: false

  X Failed to log in to github.com account old (keyring)
  - Active account: false
`
const REFUSED = "GraphQL: Could not resolve to a Repository with the name 'acme/app'. (repository)"

/** Accounts of a gh that has `personal` active; `sees`: which of them can read the repository. */
function setUp(sees: string[], more: { fixed?: boolean; gone?: string[] } = {}) {
  let at = 0
  const asked = { status: 0, tokens: [] as string[], probes: [] as (string | undefined)[] }
  const accounts = githubAccounts({
    status: async () => { asked.status++; return STATUS },
    token: async (login) => { asked.tokens.push(login); return more.gone?.includes(login) ? null : `token of ${login}` },
    nameOf: async (root) => root.startsWith('/acme') ? 'Acme/App' : null,
    fixed: () => !!more.fixed,
    now: () => at,
  })
  const probe = async (token?: string) => {
    asked.probes.push(token)
    return sees.includes(token ? token.replace('token of ', '') : 'personal')
  }
  return { accounts, asked, probe, sees, wait: (ms: number) => { at += ms } }
}

test('the accounts gh is signed in to are read from its status', () => {
  assert.deepEqual(accountsSignedIn(STATUS), [{ login: 'personal', active: true }, { login: 'work-1', active: false }, { login: 'old', active: false }])
  assert.deepEqual(accountsSignedIn('You are not logged into any GitHub hosts. To log in, run: gh auth login'), [])
  assert.deepEqual(accountsSignedIn('  ✓ Logged in to github.example.com account someone (keyring)\n  - Active account: true'), [])
})

test('only a read refused for the repository itself is a reason to try another account', () => {
  assert.equal(repositoryNotSeen(['pr', 'list'], REFUSED), true)
  assert.equal(repositoryNotSeen(['issue', 'list'], REFUSED), true)
  assert.equal(repositoryNotSeen(['api', '--hostname', 'github.com', 'repos/acme/app', '--jq', '.default_branch'], 'gh: Not Found (HTTP 404)'), true)
  assert.equal(repositoryNotSeen(['pr', 'view', '99'], 'GraphQL: Could not resolve to a PullRequest with the number of 99.'), false)
  assert.equal(repositoryNotSeen(['pr', 'list'], 'error connecting to api.github.com'), false)
  assert.equal(repositoryNotSeen(['api', 'repos/acme/app/git/ref/heads/x'], 'gh: Not Found (HTTP 404)'), false)
  assert.equal(repositoryNotSeen(['api', '--method', 'PATCH', 'repos/acme/app'], 'gh: Not Found (HTTP 404)'), false)
})

test('a repository only another account can see is asked about with that one, and no other repository is', async () => {
  const { accounts, probe, asked } = setUp(['work-1'])
  assert.equal(accounts.loginFor('/acme'), undefined)
  assert.equal(await accounts.another('/acme', probe), true)
  assert.equal(accounts.loginFor('/acme'), 'work-1')
  assert.equal(accounts.loginFor('acme/APP'), 'work-1')
  assert.equal(await accounts.tokenFor('/acme'), 'token of work-1')
  assert.equal(accounts.loginFor('/mine'), undefined)
  assert.equal(await accounts.tokenFor('/mine'), undefined)
  // The one in use was tried already.
  assert.deepEqual(asked.probes, ['token of work-1'])
  // Another folder of the same repository needs no look.
  assert.equal(await accounts.another('/acme-2', probe), true)
  assert.equal(accounts.loginFor('/acme-2'), 'work-1')
  assert.equal(asked.status, 1)
})

test('several reads refused at once look for an account once', async () => {
  const { accounts, probe, asked } = setUp(['work-1'])
  assert.deepEqual(await Promise.all([accounts.another('/acme', probe), accounts.another('/acme', probe)]), [true, true])
  assert.equal(asked.status, 1)
})

test('a repository none can see keeps the account gh has, and is tried again only later', async () => {
  const { accounts, probe, asked, wait, sees } = setUp([])
  assert.equal(await accounts.another('/acme', probe), false)
  assert.equal(accounts.loginFor('/acme'), undefined)
  assert.equal(await accounts.another('/acme', probe), false)
  assert.equal(asked.status, 1)
  sees.push('work-1')
  wait(60_000)
  assert.equal(await accounts.another('/acme', probe), true)
})

test('a folder that is not of github.com is not tried with other accounts', async () => {
  const { accounts, probe, asked } = setUp(['work-1'])
  assert.equal(await accounts.another('/mine', probe), false)
  assert.equal(asked.status, 0)
})

test('an account signed out of since is let go for all of its repositories', async () => {
  const gone: string[] = []
  const { accounts, probe, wait } = setUp(['work-1'], { gone })
  await accounts.another('/acme', probe)
  gone.push('work-1')
  wait(60_000)
  assert.equal(await accounts.tokenFor('/acme'), undefined)
  assert.equal(accounts.loginFor('/acme'), undefined)
  assert.equal(accounts.loginFor('acme/app'), undefined)
})

test('when the account found loses the repository, the one gh has is tried again', async () => {
  const { accounts, probe, sees, asked } = setUp(['work-1'])
  await accounts.another('/acme', probe)
  sees.splice(0, 1, 'personal')
  assert.equal(await accounts.another('/acme', probe), true)
  assert.equal(accounts.loginFor('/acme'), undefined)
  assert.equal(asked.probes.at(-1), undefined)
})

test('a token given by the environment leaves nothing to choose', async () => {
  const { accounts, probe, asked } = setUp(['work-1'], { fixed: true })
  assert.equal(await accounts.another('/acme', probe), false)
  assert.equal(asked.status, 0)
})
