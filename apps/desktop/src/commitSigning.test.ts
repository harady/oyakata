// A commit that has to be signed: when Git cannot sign it, the dialog says so with Git's own line
// first and no talk of hooks; while one signed with GPG waits, it says a window may ask for the passphrase.

import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { spawnSyncHidden } from './shared/hiddenChild.ts'

loadAsBuilt({
  './appState': 'export const savedSettings = () => ({}); export const sessionById = () => undefined',
  './pullRequests': 'export const createGitHubPullRequest = 0, createGitHubRepository = 0, prepareGitHubPullRequest = 0, repositoryOwner = 0',
  './draftAgent': 'export const askAgentOnce = 0, DRAFT_AGENTS = [], isDraftAgent = () => false',
})
const { setSessionFolders } = await import('./main/changes.ts')
const { changesPublishState, changesPushProgress, commitAllChanges } = await import('./main/changePublish.ts')
const { KEY_LOCKED, KEY_NOT_FOUND, NOT_SIGNED, signingRefusal } = await import('./main/commitSigning.ts')
const { noteTrustSettings } = await import('./main/folderTrust.ts')

const HOOK = 'Git could not create the commit. A Git hook may have refused it.'

// What Git wrote on the test machines (Windows, macOS, Linux), the folders shortened.
const SAID = {
  sshLocked: 'error: Enter passphrase for "/t/k/locked": Load key "/t/k/locked": incorrect passphrase supplied to decrypt private key?\nfatal: failed to write commit object',
  sshLockedLinux: 'error: ssh_askpass: exec(/usr/bin/ssh-askpass): No such file or directory?\nLoad key "/t/k/locked": incorrect passphrase supplied to decrypt private key?\nfatal: failed to write commit object',
  sshGone: "error: Couldn't load public key /t/k/gone.pub: No such file or directory?\nfatal: failed to write commit object",
  gpgGone: 'error: gpg failed to sign the data:\ngpg: skipped "gone@example.com": No secret key\n[GNUPG:] INV_SGNR 9 gone@example.com\n[GNUPG:] FAILURE sign 17\ngpg: signing failed: No secret key\nfatal: failed to write commit object',
  gpgLocked: 'error: gpg failed to sign the data:\n[GNUPG:] KEY_CONSIDERED 86F416F5386E40DB83CA5ACA139C65522D7C821C 2\n[GNUPG:] BEGIN_SIGNING H10\n[GNUPG:] PINENTRY_LAUNCHED 4742 curses 1.3.3 - - - - 501/20 0\ngpg: signing failed: Inappropriate ioctl for device\n[GNUPG:] FAILURE sign 83918950\nfatal: failed to write commit object',
  // Git and gpg in another language: gpg's status lines still tell.
  gpgGoneJa: 'error: gpg はデータに署名できませんでした:\ngpg: "gone@example.com"をスキップしました: 秘密鍵がありません\n[GNUPG:] INV_SGNR 9 gone@example.com\ngpg: 署名に失敗しました: 秘密鍵がありません\nfatal: コミットオブジェクトの書き込みに失敗しました',
}

test("a key that needs its passphrase, or is not there, is named with Git's own line first", () => {
  assert.deepEqual(signingRefusal(SAID.sshLocked, 'ssh'), { error: KEY_LOCKED, said: 'Load key "/t/k/locked": incorrect passphrase supplied to decrypt private key?' })
  assert.equal(signingRefusal(SAID.sshLockedLinux, 'ssh')?.error, KEY_LOCKED)
  assert.deepEqual(signingRefusal(SAID.sshGone, 'ssh'), { error: KEY_NOT_FOUND, said: "Couldn't load public key /t/k/gone.pub: No such file or directory?" })
  assert.deepEqual(signingRefusal(SAID.gpgGone, 'openpgp'), { error: KEY_NOT_FOUND, said: 'gpg: signing failed: No secret key' })
  assert.deepEqual(signingRefusal(SAID.gpgLocked, 'openpgp'), { error: KEY_LOCKED, said: 'gpg: signing failed: Inappropriate ioctl for device' })
  assert.deepEqual(signingRefusal(SAID.gpgGoneJa, 'openpgp'), { error: KEY_NOT_FOUND, said: 'gpg: 署名に失敗しました: 秘密鍵がありません' })
})

test('a failure that is not of signing is left to the words for hooks', () => {
  assert.equal(signingRefusal('lint failed: 3 problems', 'openpgp'), null, 'a hook refused it')
  assert.equal(signingRefusal(SAID.gpgGone, null), null, 'commits of this repository are not signed')
})

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-commit-signing-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5 }))
// Trusted, so a commit is not stopped by the question about the folder first.
noteTrustSettings({ commands: {}, trustedFolders: [base] })

function repository(name: string, signing: Record<string, string>) {
  const root = join(base, name)
  const run = (args: string[], cwd = root) => spawnSyncHidden('git', args, { cwd, encoding: 'utf8' })
  const git = (...args: string[]) => {
    const done = run(args)
    assert.equal(done.status, 0, args.join(' ') + String(done.stderr))
    return String(done.stdout)
  }
  assert.equal(run(['init', '-q', '-b', 'main', name], base).status, 0)
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['core.autocrlf', 'false']] as const) git('config', key, value)
  writeFileSync(join(root, 'a.txt'), 'start\n')
  git('add', '.')
  git('commit', '-q', '-m', 'Start')
  for (const [key, value] of Object.entries(signing)) git('config', key, value)
  writeFileSync(join(root, 'a.txt'), 'edited\n')
  setSessionFolders([root])
  const hook = (script: string) => {
    mkdirSync(join(root, 'hooks'), { recursive: true })
    writeFileSync(join(root, 'hooks', 'pre-commit'), `#!/bin/sh\n${script}\n`, { mode: 0o755 })
    git('config', 'core.hooksPath', join(root, 'hooks').replaceAll('\\', '/'))
  }
  const commit = async () => commitAllChanges(root, (await changesPublishState(root, 'commit'))?.everything?.revision, 'Signed')
  return { root, git, hook, commit }
}

// No real key nor keyring is touched: the key is a file that is not there, and gpg a program that is not.
const SSH_GONE = (root: string) => ({ 'commit.gpgSign': 'true', 'gpg.format': 'ssh', 'user.signingKey': join(root, 'gone.pub').replaceAll('\\', '/') })
const GPG_ABSENT = { 'commit.gpgSign': 'true', 'gpg.program': 'oyakata-no-such-gpg', 'user.signingKey': 'gone@example.com' }

test('an SSH key that is not there is said to be missing, with what ssh-keygen said', async (t) => {
  if (spawnSyncHidden('ssh-keygen', ['-?'], { encoding: 'utf8' }).error) return t.skip('no ssh-keygen here')
  const { root, git, commit } = repository('ssh-gone', SSH_GONE(join(base, 'ssh-gone')))
  const done = await commit()
  assert.ok(!done.ok)
  assert.equal(done.error, KEY_NOT_FOUND, JSON.stringify(done))
  assert.match(done.said ?? '', /^Couldn't load public key /)
  assert.match(done.detail ?? '', /failed to write commit object/, 'all of what Git said stays below')
  assert.equal(git('rev-list', '--count', 'HEAD').trim(), '1')
  void root
})

test('gpg that cannot be run is said to have left the commit unsigned', async () => {
  const { commit } = repository('gpg-absent', GPG_ABSENT)
  const done = await commit()
  assert.ok(!done.ok)
  assert.equal(done.error, NOT_SIGNED, JSON.stringify(done))
})

test('a hook that refuses a commit to be signed is still a hook', async () => {
  const { hook, commit } = repository('hook-first', GPG_ABSENT)
  hook('echo "lint failed" >&2\nexit 1')
  const done = await commit()
  assert.ok(!done.ok)
  assert.equal(done.error, HOOK, JSON.stringify(done))
  assert.equal('said' in done && done.said, false)
})

/** What the dialog is told while a commit's hook runs. */
async function progressWhileRunning(signing: Record<string, string>, name: string) {
  const { root, hook, commit } = repository(name, signing)
  hook('sleep 3')
  let finished = false
  const running = commit().finally(() => { finished = true })
  let seen: Awaited<ReturnType<typeof changesPushProgress>> = null
  // Looked at until the commit ends: Git may take a while to reach its hook on a busy machine.
  while (!finished && !seen) {
    await new Promise((done) => setTimeout(done, 50))
    seen = await changesPushProgress(root)
  }
  await running
  return seen
}

test('while a commit signed with GPG runs, a window for the passphrase is said to be possible; with SSH, not', async (t) => {
  assert.equal((await progressWhileRunning(GPG_ABSENT, 'gpg-waits'))?.keyWindow, true)
  assert.equal((await progressWhileRunning({}, 'unsigned-waits'))?.keyWindow, undefined)
  if (spawnSyncHidden('ssh-keygen', ['-?'], { encoding: 'utf8' }).error) return t.skip('no ssh-keygen here')
  const seen = await progressWhileRunning(SSH_GONE(join(base, 'ssh-waits')), 'ssh-waits')
  assert.ok(seen, 'it was followed')
  assert.equal(seen.keyWindow, undefined)
})

test('a commit Git could not write for another reason is not put down to signing', () => {
  assert.equal(signingRefusal('error: insufficient permission for adding an object to repository database .git/objects\nfatal: failed to write commit object', 'openpgp'), null)
})
