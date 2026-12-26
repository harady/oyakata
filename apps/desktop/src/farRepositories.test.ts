// Which repository on GitHub a folder on another machine is of (src/main/githubName.ts), and that
// nothing GitHub says of one goes there before the person agreed to it (src/main/farRepositories.ts).

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { asGithubName, githubNameAt, githubNameOf, noneOnGitHub, surelyNotGitHub } = await import('./main/githubName.ts')
const { farRepositoryNameSoon, forgetRepositoriesOn, repositoryToAgree, startFarRepositories } = await import('./main/farRepositories.ts')
const { setStartFarFolder } = await import('./main/farFolder.ts')
const { FAR_ANSWER } = await import('./shared/farJobs.ts')

const dir = mkdtempSync(join(tmpdir(), 'oyakata-repositories-'))
after(() => rmSync(dir, { recursive: true, force: true }))

test('an address on github.com gives its repository, however it is written, and no other does', () => {
  for (const address of [
    'https://github.com/example/app', 'https://github.com/example/app.git', 'https://github.com/example/app/', 'https://someone:word@github.com/example/app.git',
    'ssh://git@github.com/example/app.git', 'ssh://git@ssh.github.com:443/example/app.git', 'git@github.com:example/app.git', 'github.com:example/app', 'git://github.com/example/app',
  ]) assert.equal(githubNameOf(address), 'example/app', address)
  for (const address of [
    'https://github.com.example.com/example/app', 'https://example.com/github.com/example/app', 'git@example.com:example/app.git', 'https://github.com/example', 'https://github.com/example/app/more',
    'https://github.com/example/..', 'file:///github.com/example/app', '/srv/git/app.git', 'C:/work/app', '', 'https://',
  ]) assert.equal(githubNameOf(address), null, address)
  assert.equal(asGithubName('example/app --web'), null)
  assert.equal(asGithubName('-R/app\n'), null)
  assert.equal(asGithubName({}), null)
})

test('only a folder or a service known to be another is surely not GitHub', () => {
  for (const address of [
    'git@gitlab.com:team/app.git', 'https://gitlab.example.com/team/app.git', 'ssh://git@gitlab.example.com:2222/team/app.git', 'https://someone@bitbucket.org/team/app.git',
    'git@ssh.dev.azure.com:v3/team/app/app', 'https://team.visualstudio.com/app/_git/app', 'gitea.example.com:team/app', '/srv/git/app.git', '../app.git', 'C:\\git\\app.git', 'D:/git/app.git', 'file:///srv/git/app.git',
  ]) assert.equal(surelyNotGitHub(address), true, address)
  // A company's own GitHub, a name from the settings of ssh, and what cannot be read.
  for (const address of [
    'https://github.com/example/app.git', 'git@github.com:example/gitlab.git', 'git@github.example.com:team/app.git', 'git@code.example.com:team/app.git', 'https://git.example.com/gitlab/app.git',
    'work:example/app.git', 'https://notgitlab.example.com/team/app', '',
  ]) assert.equal(surelyNotGitHub(address), false, address)
})

test('a repository is elsewhere when none of its remotes can be on GitHub', async () => {
  const root = mkdtempSync(join(dir, 'remotes-'))
  assert.equal(await noneOnGitHub(join(root, 'missing')), false)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true })
  git('init', '-q')
  assert.equal(await noneOnGitHub(root), true)
  git('remote', 'add', 'origin', 'git@gitlab.example.com:team/app.git')
  git('remote', 'add', 'copy', join(root, 'a copy.git'))
  assert.equal(await noneOnGitHub(root), true)
  git('remote', 'add', 'server', 'git@code.example.com:team/app.git')
  assert.equal(await noneOnGitHub(root), false)
  git('remote', 'set-url', 'server', 'https://github.com/example/app.git')
  assert.equal(await noneOnGitHub(root), false)
})

test('of several remotes the one gh would take counts', async () => {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, windowsHide: true })
  git('init', '-q')
  assert.equal(await githubNameAt(dir), null)
  git('remote', 'add', 'mine', 'https://github.com/person/app.git')
  assert.equal(await githubNameAt(dir), 'person/app')
  git('remote', 'add', 'origin', 'git@github.com:person/fork.git')
  assert.equal(await githubNameAt(dir), 'person/fork')
  git('remote', 'add', 'upstream', 'https://github.com/example/app')
  assert.equal(await githubNameAt(dir), 'example/app')
  git('config', 'remote.origin.gh-resolved', 'base')
  assert.equal(await githubNameAt(dir), 'person/fork')
  git('config', 'remote.origin.gh-resolved', 'example/chosen')
  assert.equal(await githubNameAt(dir), 'example/chosen')
})

test('a menu waits only a moment for the machine, and has a name that came late the next time', async () => {
  const output = new PassThrough()
  const late: (() => void)[] = []
  setStartFarFolder(() => {
    const input = new PassThrough()
    input.setEncoding('utf8').on('data', (text: string) => {
      const n = /"n":(\d+)/.exec(text)?.[1]
      if (n) late.push(() => void output.write(`\n${FAR_ANSWER}${JSON.stringify({ n: Number(n), part: JSON.stringify({ ok: true, value: 'example/app' }), last: true })}\n`))
    })
    return { input, output, errors: new PassThrough(), ended: new Promise(() => {}), stop: () => {} }
  })
  const root = 'ssh://quiet/srv/app'
  const start = Date.now()
  assert.equal(await farRepositoryNameSoon(root, 50), null)
  assert.ok(Date.now() - start < 5_000)
  late[0]!()
  await new Promise((done) => setTimeout(done, 100))
  assert.equal(await farRepositoryNameSoon(root, 50), 'example/app')
})

test('a repository is agreed to once for each folder there, and again when it is another', () => {
  const file = join(dir, 'agreed.json')
  const root = 'ssh://box/home/me/app'
  const url = 'https://github.com/example/app/pull/7'
  startFarRepositories(file)
  // A folder here needs no such yes: its agent has this computer's gh.
  assert.equal(repositoryToAgree(process.cwd(), url), null)
  assert.deepEqual(repositoryToAgree(root, url), { repository: 'example/app', machine: 'box', path: '/home/me/app' })
  // A yes to another one than is to be sent is none.
  assert.ok(repositoryToAgree(root, url, 'example/other'))
  assert.ok(repositoryToAgree(root, url, true))
  assert.equal(repositoryToAgree(root, url, 'example/app'), null)
  assert.equal(repositoryToAgree(root, 'https://github.com/Example/App/pull/8'), null)

  startFarRepositories(file)
  assert.equal(repositoryToAgree(root, url), null)
  assert.ok(repositoryToAgree('ssh://box/home/me/other', url))
  assert.ok(repositoryToAgree('ssh://spare/home/me/app', url))
  const secret = 'https://github.com/example/secret/pull/7'
  assert.deepEqual(repositoryToAgree(root, secret), { repository: 'example/secret', machine: 'box', path: '/home/me/app', before: 'example/app' })
  // What is no pull request's address can be agreed to by no answer.
  assert.equal(repositoryToAgree(root, 'https://example.com/example/app/pull/7', '')?.repository, '')

  forgetRepositoriesOn('ssh:spare')
  assert.equal(repositoryToAgree(root, url), null)
  forgetRepositoriesOn('ssh:box')
  assert.ok(repositoryToAgree(root, url))
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {})
})

test('what was agreed to is taken out of a file that could not be read at the start, or not said to be', () => {
  const file = join(dir, 'held.json')
  mkdirSync(file)
  startFarRepositories(file)
  assert.equal(forgetRepositoriesOn('ssh:box'), false)
  rmSync(file, { recursive: true })
  writeFileSync(file, JSON.stringify({ 'ssh://box/work': 'example/app' }))
  assert.equal(forgetRepositoriesOn('ssh:box'), true)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {})
})
