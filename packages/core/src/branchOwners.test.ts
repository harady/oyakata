import { test } from 'node:test'
import assert from 'node:assert/strict'
import { branchOwners, ownerInAddress, parsePullRequests } from './index.ts'

const settings = (o: Record<string, string>) => Object.entries(o).map(([key, value]) => key + '\n' + value + '\0').join('')
const item = (number: number, branch: string, login: string | null, state = 'OPEN') => ({ headRefName: branch, number, state, isDraft: false, url: `https://github.com/o/r/pull/${number}`,
  updatedAt: `2026-11-${10 + number}T00:00:00Z`, title: '', headRepositoryOwner: login === null ? null : { login } })
const shown = (list: unknown[], o: Record<string, string>) => parsePullRequests(JSON.stringify(list), branchOwners(settings(o)))

test('the owner is read from every way to write the address of a repository', () => {
  for (const address of ['https://github.com/Me/app', 'https://github.com/me/app.git', 'https://user@github.com/me/app/', 'git@github.com:me/app.git', 'ssh://git@github.com:22/me/app.git', 'gh:me/app', 'git@work:me/app.git']) {
    assert.equal(ownerInAddress(address), 'me', address)
  }
  for (const address of ['', 'app', 'C:\\work\\app']) assert.equal(ownerInAddress(address), undefined, address)
})

test('a branch of the same name in a fork of someone else is not the branch here', () => {
  const clone = { 'remote.origin.url': 'https://github.com/o/r.git' }
  assert.deepEqual(shown([item(5, 'patch-1', 'stranger')], clone), {})
  const both = shown([item(5, 'patch-1', 'stranger'), item(4, 'patch-1', 'O')], clone)
  assert.equal(both['patch-1']?.number, 4)
  assert.equal(both['patch-1']?.own, true)
})

test('in a clone of a fork, only the pull request from that fork is its own', () => {
  const fork = { 'remote.origin.url': 'git@github.com:me/r.git', 'remote.upstream.url': 'https://github.com/o/r' }
  const found = shown([item(5, 'patch-1', 'o'), item(4, 'patch-1', 'me', 'MERGED')], fork)
  assert.equal(found['patch-1']?.number, 4, 'its own comes before an open one of the other')
  assert.equal(shown([item(5, 'patch-1', 'o')], fork)['patch-1']?.own, undefined)
})

test('what git is told of a branch counts before the usual remote', () => {
  const two = { 'remote.origin.url': 'https://github.com/o/r', 'remote.mine.url': 'https://github.com/me/r' }
  const of = (o: Record<string, string>) => {
    const { known: _known, at: _at, ...rest } = branchOwners(settings({ ...two, ...o }))('fix')
    return rest
  }
  assert.deepEqual(of({}), { to: 'o', maybe: ['o', 'me'] })
  assert.deepEqual(of({ 'branch.fix.remote': 'mine', 'branch.fix.merge': 'refs/heads/fix' }), { to: 'me', maybe: ['me'] })
  assert.deepEqual(of({ 'branch.fix.pushremote': 'mine' }), { to: 'me', maybe: ['me'] })
  assert.deepEqual(of({ 'remote.pushdefault': 'mine' }), { to: 'me', maybe: ['me'] })
  assert.deepEqual(of({ 'branch.fix.remote': 'https://github.com/other/r.git', 'branch.fix.merge': 'refs/heads/fix' }), { to: 'other', maybe: ['other'] })
  // Made from origin/main: that says where it started, not where it goes.
  assert.deepEqual(of({ 'branch.fix.remote': 'origin', 'branch.fix.merge': 'refs/heads/main' }), { to: 'o', maybe: ['o', 'me'] })
  assert.deepEqual(of({ 'branch.fix.remote': 'origin', 'branch.fix.merge': 'refs/pull/9/head' }), { maybe: [], pullRequest: 9 })
})

test('a branch checked out from a pull request is of that one only', () => {
  const o = { 'remote.origin.url': 'https://github.com/o/r', 'branch.fix.remote': 'origin', 'branch.fix.merge': 'refs/pull/9/head' }
  const found = shown([item(8, 'fix', 'o'), item(9, 'fix', 'stranger')], o)
  assert.equal(found.fix?.number, 9)
  assert.equal(found.fix?.own, true)
})

test('a repository renamed or moved since the clone was made keeps its pull requests', () => {
  const old = { 'remote.origin.url': 'https://github.com/old-name/r.git' }
  const found = shown([item(7, 'fix', 'o')], old)
  assert.equal(found.fix?.number, 7)
  assert.equal(found.fix?.own, undefined, 'by the names alone it is not known to be its own')
})

test('one at the commit of the branch here is its own, whatever its owner is called now', () => {
  const [mine, other] = ['a'.repeat(40), 'b'.repeat(40)]
  const at = (number: number, login: string, headRefOid: string) => ({ ...item(number, 'fix', login), headRefOid })
  const read = (list: unknown[], o: Record<string, string>, refs: string) => parsePullRequests(JSON.stringify(list), branchOwners(settings(o), refs))
  const old = { 'remote.origin.url': 'https://github.com/old-name/r.git' }
  assert.equal(read([at(7, 'o', mine)], old, `${mine} refs/heads/fix\n`).fix?.own, true)
  // Commits not pushed yet: known by where it was last pushed.
  assert.equal(read([at(7, 'o', mine)], old, `${other} refs/heads/fix\n${mine} refs/remotes/origin/fix\n`).fix?.own, true)
  // An account renamed since, in a clone of its fork.
  const fork = { 'remote.origin.url': 'https://github.com/me-before/r', 'remote.upstream.url': 'https://github.com/o/r' }
  assert.equal(read([at(7, 'me-now', mine)], fork, `${mine} refs/heads/fix\n`).fix?.own, true)
  // The copy fetched from a remote it is not pushed to says nothing of the branch here.
  assert.deepEqual(read([at(8, 'stranger', other)], { 'remote.origin.url': 'https://github.com/o/r', 'remote.theirs.url': 'https://github.com/stranger/r' }, `${mine} refs/heads/fix\n${other} refs/remotes/theirs/fix\n`).fix?.own, undefined)
})

test('what cannot be told is shown as before, and never called its own', () => {
  assert.equal(shown([item(5, 'fix', 'o')], {}).fix?.own, undefined)
  assert.equal(shown([item(5, 'fix', null)], { 'remote.origin.url': 'https://github.com/o/r' }).fix?.own, undefined)
  assert.equal(parsePullRequests(JSON.stringify([item(5, 'fix', 'o')])).fix?.number, 5)
})
