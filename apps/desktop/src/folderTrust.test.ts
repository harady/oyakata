// Whose trust counts for a folder a chat starts in: the folder's own, or that of the repository that lists it as a worktree. With real git, in a temporary folder.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, lstatSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { farTaskAsksAbout, folderTrusted, mayBringCodexSettings, noteTrustSettings, personTrusted, placeToKeep, repositoryTrusted, setPlaceKeeper, trustedFoldersAround, trustedHereNow } = await import('./main/folderTrust.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-trust-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
beforeEach(() => { delete process.env.OYAKATA_TRUST_ALL_FOLDERS })
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const folder = (...parts: string[]) => {
  const path = join(base, ...parts)
  mkdirSync(path, { recursive: true })
  return path
}
const slashes = (path: string) => path.split('\\').join('/')

const root = folder('app')
git(root, 'init', '-q', '-b', 'main')
writeFileSync(join(root, 'file.txt'), 'one\n')
mkdirSync(join(root, 'docs'))
writeFileSync(join(root, 'docs', 'page.txt'), 'one\n')
git(root, 'add', '.')
git(root, 'commit', '-qm', 'first')
const beside = join(base, 'beside')
git(root, 'worktree', 'add', '-q', '-b', 'beside', beside)

const claudeHome = folder('claude-home')
const codexHome = folder('codex-home')
const env = { CLAUDE_CONFIG_DIR: claudeHome, CODEX_HOME: codexHome }
const here = { commands: {}, trustedFolders: [root] }
const nobody = { commands: {} }
const AGENTS = ['claude', 'codex', 'gemini'] as const
const each = async (settings: typeof nobody, path: string, expected: boolean) => {
  for (const vendor of AGENTS) assert.equal(await folderTrusted(settings, vendor, path, env), expected, `${vendor} in ${path}`)
}

test('a folder is trusted by itself, by the one it is in, and by the repository it is a worktree of', async () => {
  await each(nobody, root, false)
  await each(here, root, true)
  await each(here, join(root, 'docs'), true)
  await each(here, beside, true)
  await each(here, join(beside, 'docs'), true)
  await each(here, folder('elsewhere'), false)
  await each(here, join(base, 'not-there'), false)
})

test('a worktree reached through a link is the same worktree', async () => {
  const link = join(base, 'link')
  symlinkSync(beside, link, process.platform === 'win32' ? 'junction' : 'dir')
  await each(here, link, true)
})

test('the folders trusted here that a folder is, is in, or is a worktree of', async () => {
  const around = (settings: typeof nobody, path: string) => trustedFoldersAround(settings, path)
  assert.deepEqual(await around(here, root), [root])
  assert.deepEqual(await around(here, join(root, 'docs')), [root])
  assert.deepEqual(await around(here, beside), [root])
  assert.equal((await around(nobody, root)).length, 0)
  assert.equal((await around(here, base)).length, 0)
  assert.equal((await around({ commands: {}, trustedFolders: [join(root, 'docs')] } as typeof nobody, root)).length, 0)
  const link = join(base, 'around-link')
  leadTo(link, root)
  const trusted = { commands: {}, trustedFolders: [link], trustedPlaces: { [link]: root } }
  assert.deepEqual(await around(trusted, link), [link])
  leadTo(link, folder('around-other'))
  assert.equal((await around(trusted, link)).length, 0)
})

test('a folder may bring settings for Codex when it, or one it is in, has a .codex of its own', () => {
  const app = folder('with-codex', 'app')
  assert.equal(mayBringCodexSettings(app, codexHome), false)
  folder('with-codex', '.codex')
  assert.equal(mayBringCodexSettings(app, codexHome), true)
  assert.equal(mayBringCodexSettings(app, join(base, 'with-codex', '.codex')), false)
})

/** Makes `link` lead to `to`, in place of the link or the empty folder that is there. */
const leadTo = (link: string, to: string) => {
  const there = lstatSync(link, { throwIfNoEntry: false })
  if (there) (process.platform === 'win32' || there.isDirectory() ? rmdirSync : unlinkSync)(link)
  symlinkSync(to, link, process.platform === 'win32' ? 'junction' : 'dir')
}

test('trusted through a link, a folder is trusted until the link leads elsewhere', async () => {
  const link = join(base, 'way-in')
  const lead = (to: string) => leadTo(link, to)
  const other = folder('other-app')
  git(other, 'init', '-q', '-b', 'main')
  lead(root)
  const trusted = { commands: {}, trustedFolders: [link, root], trustedPlaces: { [link]: root } }
  noteTrustSettings(trusted)
  const all = async (path: string, expected: boolean) => {
    await each(trusted, path, expected)
    assert.equal(await personTrusted(trusted, path), expected)
    assert.equal(await repositoryTrusted(path), expected)
    if (path !== beside) assert.equal(trustedHereNow(trusted, path), expected)
  }
  for (const path of [link, join(link, 'docs'), root, beside]) await all(path, true)
  lead(other)
  await all(link, false)
  await all(other, false)
  for (const path of [root, beside]) await all(path, true)
  // Kept by an earlier version, with no place: read as it was then, and no wider.
  lead(root)
  const before = { commands: {}, trustedFolders: [link] }
  await each(before, link, true)
  await each(before, root, false)
  assert.equal(existsSync(join(root, 'file.txt')), true)
})

test('a folder that was no link is asked about once a link is in its place', async () => {
  const plain = folder('plain')
  git(plain, 'init', '-q', '-b', 'main')
  const link = join(base, 'to-plain')
  leadTo(link, plain)
  const trusted = { commands: {}, trustedFolders: [plain, link], trustedPlaces: { [plain]: plain, [link]: plain } }
  noteTrustSettings(trusted)
  for (const path of [plain, link]) {
    await each(trusted, path, true)
    assert.equal(await repositoryTrusted(path), true)
  }
  await rm(join(plain, '.git'), { recursive: true, force: true })
  leadTo(plain, folder('put-there'))
  for (const path of [plain, link]) {
    await each(trusted, path, false)
    assert.equal(trustedHereNow(trusted, path), false)
    assert.equal(await repositoryTrusted(path), false)
  }
})

test('where a trusted folder is is told as it is first used, once', async () => {
  const kept: [string, string][] = []
  setPlaceKeeper((trusted, place) => kept.push([trusted, place]))
  const link = join(base, 'first-way-in')
  leadTo(link, root)
  const plain = folder('first-plain')
  const gone = join(base, 'not-there-now')
  const settings = { commands: {}, trustedFolders: [link, plain, gone, 'ssh://box/home/me/app'] }
  const told = async (count: number) => {
    for (let n = 0; kept.length < count && n < 200; n++) await new Promise((r) => setTimeout(r, 10))
    await new Promise((r) => setTimeout(r, 50))
  }
  for (let n = 0; n < 2; n++) await each(settings, join(link, 'docs'), true)
  await told(1)
  assert.deepEqual(kept, [[link, root]], 'only of the one used')
  assert.equal(trustedHereNow(settings, plain), true)
  // Nothing is kept of one that is not there, nor of one on another machine.
  await each(settings, gone, true)
  await each(settings, 'ssh://box/home/me/app', true)
  await told(2)
  assert.deepEqual(kept, [[link, root], [plain, plain]])
  assert.equal(await placeToKeep(gone), null)
  assert.equal(await placeToKeep('ssh://box/home/me/app'), null)
  assert.equal(await placeToKeep('relative'), null)
})

test('a folder its repository does not list as a worktree is asked about by itself', async () => {
  const gitDir = slashes(join(root, '.git'))
  const plain = folder('unlisted-1')
  writeFileSync(join(plain, '.git'), `gitdir: ${gitDir}\n`)
  const named = folder('unlisted-2')
  writeFileSync(join(named, '.git'), `gitdir: ${gitDir}/worktrees/beside\n`)
  const common = folder('unlisted-3')
  mkdirSync(join(common, '.git'))
  writeFileSync(join(common, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  writeFileSync(join(common, '.git', 'commondir'), `${gitDir}\n`)
  for (const path of [plain, named, common]) {
    assert.equal(slashes(git(path, 'rev-parse', '--path-format=absolute', '--git-common-dir')).toLowerCase(), gitDir.toLowerCase())
    await each(here, path, false)
    await each(here, folder(path.slice(base.length + 1), 'inside'), false)
  }
})

test('what each agent has on record counts for that agent, and for the worktrees too', async () => {
  writeFileSync(join(claudeHome, '.claude.json'), JSON.stringify({ projects: { [slashes(root)]: { hasTrustDialogAccepted: true } } }))
  writeFileSync(join(codexHome, 'config.toml'), `[projects.'${root}']\ntrust_level = "trusted"\n`)
  const unlisted = join(base, 'unlisted-1')
  assert.ok(existsSync(join(unlisted, '.git')))
  for (const vendor of ['claude', 'codex'] as const) {
    assert.equal(await folderTrusted(nobody, vendor, root, env), true, vendor)
    assert.equal(await folderTrusted(nobody, vendor, beside, env), true, vendor)
    assert.equal(await folderTrusted(nobody, vendor, unlisted, env), false, vendor)
    // Another account's records say nothing.
    assert.equal(await folderTrusted(nobody, vendor, root, { CLAUDE_CONFIG_DIR: base, CODEX_HOME: base }), false, vendor)
  }
  assert.equal(await folderTrusted(nobody, 'gemini', root, env), false)
})

test('only what the person answered here is told to an agent that asks by itself', async () => {
  for (const path of [root, join(root, 'docs'), beside]) assert.equal(await personTrusted(here, path), true, path)
  assert.equal(await personTrusted(here, folder('elsewhere')), false)
  assert.equal(await personTrusted(here, join(base, 'unlisted-1')), false)
  process.env.CLAUDE_CONFIG_DIR = claudeHome
  process.env.OYAKATA_TRUST_ALL_FOLDERS = '1'
  try {
    assert.equal(await personTrusted(nobody, root), false)
  } finally {
    delete process.env.CLAUDE_CONFIG_DIR
    delete process.env.OYAKATA_TRUST_ALL_FOLDERS
  }
})

test('the servers a folder sets up are not started by a look at them until it is trusted', async () => {
  const { mcpList } = await import('./main/mcpManage.ts')
  const { setSessionFolders } = await import('./main/changes.ts')
  const strange = folder('strange')
  setSessionFolders([strange])
  const ran = join(base, 'ran.txt')
  const program = join(base, 'agent.mjs')
  writeFileSync(program, `import { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(ran)}, 'ran')\n`)
  const agent = { command: `node "${program}"`, env: { ...process.env, ...env } }
  const refused = await mcpList(strange, { ...agent, settings: nobody })
  assert.ok(!refused.ok && refused.error.startsWith('This folder is not trusted yet.'), JSON.stringify(refused))
  assert.ok(!existsSync(ran))
  await mcpList(strange, { ...agent, settings: { commands: {}, trustedFolders: [strange] } })
  assert.ok(existsSync(ran))
})

test('a task on another machine is asked about till its folder is trusted; one of this computer is not here', () => {
  noteTrustSettings({ commands: {}, trustedFolders: ['ssh://box/home/me/api'] })
  assert.equal(farTaskAsksAbout({ cwd: 'ssh://box/home/me/tools' }), 'ssh://box/home/me/tools')
  assert.equal(farTaskAsksAbout({ cwd: 'ssh://other/home/me/api' }), 'ssh://other/home/me/api')
  assert.equal(farTaskAsksAbout({ cwd: 'ssh://box/home/me/api' }), null)
  // Taken back, or another machine has the name now (see index.ts), it is asked about again.
  noteTrustSettings({ commands: {} })
  assert.equal(farTaskAsksAbout({ cwd: 'ssh://box/home/me/api' }), 'ssh://box/home/me/api')
  assert.equal(farTaskAsksAbout({ cwd: '/home/me/tools' }), null)
})
