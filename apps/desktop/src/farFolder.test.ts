// The changes of a folder on another machine (src/main/farFolder.ts), read by the part that answers
// there (folderServe.ts) from a real repository. The connection between them is a stand-in;
// e2e/far-host.e2e.mjs goes over a real one.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { after, beforeEach, test } from 'node:test'
import type { BranchChanges } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'
import type { FarFolderMessage, FarFolderRequest } from './shared/farFolderJobs.ts'

// The draft an agent writes, and telling the window, need the running app.
loadAsBuilt({ '../changesDraft': 'export const draftChangesText = () => null', '../mainContext': 'export const send = () => {}' })
const { askFar, askMachine, farFoldersReached, farRepositoriesInside, onFarFolderChanged, onLookAgainFar, setFarFolders, setFarWatched, setStartFarFolder, startFarFolder } = await import('./main/farFolder.ts')
const { serveFolders } = await import('./main/folderServe.ts')
const { changeActions, changeCalls } = await import('./main/farCalls/changes.ts')
const { worktreeCalls } = await import('./main/farCalls/worktrees.ts')
const { checkFarArchived, cleanFarArchived, createFarWorktree, farStartingPoints, farWorktreeHasChanges, farWorktreeLinks, farWorktreeOf, farWorktreeState, listFarWorktrees, farRepoFile, madeFarWorktree, makeFarWorktreeAgain, missingFarFolders, removeFarWorktree, runFarArchive, startFarWorktrees, moveInFar, takeBackFar } = await import('./main/farWorktrees.ts')
const { awaitClaim, takeBackUnclaimed } = await import('./main/unclaimedWorktrees.ts')
const { registerChangesIpc } = await import('./main/ipc/changesIpc.ts')
const { eachLine, FAR_ANSWER } = await import('./shared/farJobs.ts')
type FarProgram = import('./main/farParts.ts').FarProgram
type Serve = (request: FarFolderRequest) => void

const box = { kind: 'ssh', name: 'box' } as const
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-far-changes-')))
after(() => rmSync(dir, { recursive: true, force: true }))
const slashed = (path: string) => path.replaceAll('\\', '/')
const place = (path: string) => `ssh://box${slashed(path).startsWith('/') ? '' : '/'}${slashed(path)}`
const wait = (ms = 20) => new Promise((done) => setTimeout(done, ms))

function repository(name: string): string {
  const root = join(dir, name)
  mkdirSync(root, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, windowsHide: true })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(root, 'a.txt'), 'one\n')
  git('add', '.')
  git('commit', '-qm', 'first')
  writeFileSync(join(root, 'a.txt'), 'one\ntwo é\n')
  writeFileSync(join(root, 'new.txt'), 'new\n')
  return root
}

/** A connection to `serve`: the app's lines go to it and its messages come back, until it is cut. */
function connection(serve: (say: (message: FarFolderMessage) => void) => Serve) {
  const input = new PassThrough()
  const output = new PassThrough()
  const lines: Record<string, unknown>[] = []
  let end: (e: { code: number | null }) => void = () => {}
  const program: FarProgram = { input, output, errors: new PassThrough(), ended: new Promise((done) => (end = done)), stop: () => end({ code: null }) }
  // Each takes a moment on its way, as on a real one.
  const take = serve((message) => void setImmediate(() => output.write(`\n${FAR_ANSWER}${JSON.stringify(message)}\n`)))
  input.on('data', eachLine((line) => {
    const said = JSON.parse(line) as Record<string, unknown>
    lines.push(said)
    if (!('env' in said)) take(said as unknown as FarFolderRequest)
  }))
  // `says`: what ssh printed before it ended.
  return { program, lines, cut: (says = '') => { if (says) (program.errors as PassThrough).write(says); setImmediate(() => end({ code: 255 })) } }
}

let made: ReturnType<typeof connection>[] = []
let there: ((say: (message: FarFolderMessage) => void) => Serve) | null = null
let told = 0
setStartFarFolder((machine) => {
  assert.deepEqual(machine, box)
  if (!there) return null
  const one = connection(there)
  made.push(one)
  return startFarFolder(() => one.program, { helper: ['node', 'far.js'] }, { HOME: '/home/me' })
})
const real = (say: (message: FarFolderMessage) => void) => serveFolders(Object.fromEntries(Object.entries({ ...changeCalls, ...changeActions, ...worktreeCalls }).map(([name, call]) => [name, (_tell, ...args) => (call as (...given: unknown[]) => unknown)(...args)])) as Parameters<typeof serveFolders>[0], say)

beforeEach(() => {
  setFarFolders([], [])
  made = []
  there = null
  told = 0
})
onLookAgainFar((machine) => {
  assert.deepEqual(machine, box)
  told++
})

test('changes are read there once the machine is reached, and nothing connects before', async () => {
  const root = repository('app')
  setFarFolders([place(root), join(dir, 'app')], [place(root)])
  assert.deepEqual(await askFar(place(root), 'changes:list'), { ok: false, why: 'apart' })
  assert.equal(made.length, 0)

  there = real
  told = 0
  farFoldersReached(box)
  assert.equal(told, 1)
  const answer = await askFar<BranchChanges>(place(root), 'changes:list', (path) => [path, undefined, undefined])
  assert.ok(answer.ok)
  assert.deepEqual(answer.value.uncommitted.map((f) => [f.path, f.added, f.removed]), [['a.txt', 1, 0], ['new.txt', 1, 0]])
  assert.deepEqual(made[0]!.lines.slice(0, 2), [{ env: { HOME: '/home/me' } }, { allow: { folders: [slashed(root)], trusted: [slashed(root)], inside: {} } }])
  const diff = await askFar<{ lines: { kind: string; text: string }[] }>(place(root), 'changes:diff', (path) => [path, 'uncommitted', 'a.txt', undefined, undefined, undefined])
  assert.ok(diff.ok)
  assert.deepEqual(diff.value.lines.filter((l) => l.kind === 'add').map((l) => l.text), ['two é'])
  assert.equal(made.length, 1)
})

test('what changed inside a submodule there is read, and the lines of each file', async () => {
  there = real
  const root = repository('with-library')
  execFileSync('git', ['-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', repository('library'), 'libs/ui'], { cwd: root, windowsHide: true })
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'library'], { cwd: root, windowsHide: true })
  writeFileSync(join(root, 'libs', 'ui', 'a.txt'), 'other\n')
  writeFileSync(join(root, 'libs', 'ui', 'new.txt'), 'new\n')
  setFarFolders([place(root)], [place(root)])
  farFoldersReached(box)
  const inside = await askFar<{ files: { path: string }[] }>(place(root), 'changes:submodule', (path) => [path, 'uncommitted', 'libs/ui'])
  assert.ok(inside.ok)
  assert.deepEqual(inside.value.files.map((file) => file.path), ['a.txt', 'new.txt'])
  const diff = await askFar<{ lines: { kind: string; text: string }[] }>(place(root), 'changes:submodule-diff', (path) => [path, 'uncommitted', 'libs/ui', 'new.txt'])
  assert.ok(diff.ok && diff.value.lines.some((line) => line.kind === 'add' && line.text === 'new'))
})

test('a worktree made there that the app never heard of is taken back, and one it heard of stays', async () => {
  const root = repository('unheard')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' })
  const trees = () => git('worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('branch ')).map((line) => line.slice(18)).sort()
  there = real
  assert.ok((await createFarWorktree(place(root), { name: 'heard' }, undefined)).ok)
  // Its connection is cut as the answer is on its way.
  there = (say) => {
    const serve = real((message) => ('part' in message ? made.at(-1)!.cut() : say(message)))
    return serve
  }
  made.at(-1)!.cut()
  await wait()
  const unheard = async (name: string) => {
    const answer = await createFarWorktree(place(root), { name }, undefined)
    assert.ok(!answer.ok && /cut off/.test(answer.error))
  }
  await unheard('lost')
  assert.deepEqual(trees(), ['main', 'worktree-heard', 'worktree-lost'])
  await takeBackUnclaimed()
  assert.deepEqual(trees(), ['main', 'worktree-heard'])
  assert.ok(!existsSync(join(root, '.claude', 'worktrees', 'lost')))
  assert.ok(!git('branch', '--list', 'worktree-lost').trim())
  // Not once something was put in it since, nor when it was heard of; and one heard of too late is not said to be there.
  const heard = join(root, '.claude', 'worktrees', 'heard')
  let removed = 0
  const remove = async () => void removed++
  await awaitClaim('claimed', heard, remove)
  assert.equal(worktreeCalls['worktrees:claim'](root, 'claimed'), true)
  await takeBackUnclaimed()
  await awaitClaim('used', heard, remove)
  writeFileSync(join(heard, 'mine.txt'), 'mine\n')
  await takeBackUnclaimed()
  assert.equal(removed, 0)
  await awaitClaim('late', heard, remove, 1)
  for (let n = 0; !removed && n < 500; n++) await wait()
  assert.equal(removed, 1)
  assert.equal(worktreeCalls['worktrees:claim'](root, 'late'), false)
  assert.equal(worktreeCalls['worktrees:claim'](root, 'no such mark'), false)
})

test('a worktree made there for a conversation that did not come to be in it is taken back, and only that one', async () => {
  const root = repository('taken back')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' })
  const all = () => [git('worktree', 'list'), git('for-each-ref')].join()
  there = real
  const before = all()
  const commit = git('rev-parse', 'HEAD').trim()
  const branch = { name: 'fix-login', was: null }
  const move = () => moveInFar(place(root), { id: '55555555', bundle: null, commit, changes: null, branch, inside: '' })
  const made = await move()
  assert.ok(made.ok, JSON.stringify(made))
  assert.notEqual(all(), before)
  assert.equal(await takeBackFar(made.path, { branch, commit }), true)
  assert.equal(all(), before)
  assert.equal(await takeBackFar(made.path, { branch, commit }), false, 'it is not known any more')
  // Another is at its place by now.
  const again = await move()
  assert.ok(again.ok)
  const path = join(root, '.claude', 'worktrees', 'fix-login')
  git('worktree', 'remove', '--force', path)
  git('worktree', 'add', '-q', path, 'fix-login')
  assert.equal(await takeBackFar(again.path, { branch, commit }), false)
  assert.ok(existsSync(join(path, '.git')))
})

test('the worktrees of a repository there are read before a session is there', async () => {
  const root = repository('treed')
  const tree = join(dir, 'treed-fix')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'pipe' })
  git('worktree', 'add', '-q', '-b', 'fix', tree)
  await assert.rejects(listFarWorktrees(place(root)), /not connected/)
  await assert.rejects(farWorktreeOf(place(root)), /not connected/)
  assert.equal(made.length, 0)

  there = real
  const list = { root: place(root), rootBranch: 'main', worktrees: [{ path: place(tree), branch: 'fix' }] }
  assert.deepEqual(await listFarWorktrees(place(root)), list)
  assert.deepEqual(await listFarWorktrees(place(tree)), list)
  assert.deepEqual(await farWorktreeOf(place(tree)), { root: place(root), path: place(tree), branch: 'fix', existing: true })
  assert.equal(await farWorktreeOf(place(root)), null)
  assert.equal(await listFarWorktrees(place(dir)), null)
  const settings = { commands: {}, repositoryPreferences: [{ folder: root, base: 'main' }, { folder: place(root), base: 'fix' }] }
  const points = await farStartingPoints(place(tree), settings)
  assert.deepEqual({ ...points, branches: points?.branches.sort(), inUse: points?.inUse.sort() }, { root: place(root), default: 'fix', branches: ['fix', 'main'], inUse: ['fix', 'main'] })
  // That a folder was asked about this way lets nothing else be asked of it.
  assert.deepEqual(await askFar(place(root), 'changes:list'), { ok: false, why: 'failed', message: 'Not in a folder of a session' })
})

test('whether a worktree there has changes is told, and one that cannot be read is not called clean', async () => {
  const root = repository('looked')
  const tree = join(dir, 'looked-fix')
  execFileSync('git', ['worktree', 'add', '-q', '-b', 'fix', tree], { cwd: root, windowsHide: true, stdio: 'pipe' })
  await assert.rejects(farWorktreeHasChanges(place(root), place(tree)), /not connected/)
  there = real
  assert.equal(await farWorktreeHasChanges(place(root), place(tree)), false)
  writeFileSync(join(tree, 'note.txt'), 'mine\n')
  assert.equal(await farWorktreeHasChanges(place(root), place(tree)), true)
  writeFileSync(join(root, '.git', 'worktrees', 'looked-fix', 'index'), 'not an index')
  await assert.rejects(farWorktreeHasChanges(place(root), place(tree)), /could not read the changes/)
})

test('a worktree is made there, and only that one is deleted', async () => {
  const root = repository('making')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const branches = () => git('branch', '--format=%(refname:short)').split(/\r?\n/).filter(Boolean).sort().join()
  const file = join(dir, 'made.json')
  startFarWorktrees(file)
  const cut = await createFarWorktree(place(root), {}, undefined)
  assert.ok(!cut.ok && /not connected/.test(cut.error))
  there = real

  // The settings' folder for worktrees is one of this computer.
  const made = await createFarWorktree(place(root), { name: 'try', branchPrefix: 'my-', folder: join(dir, 'here') }, undefined)
  assert.ok(made.ok)
  const at = join(root, '.claude', 'worktrees', 'try')
  assert.deepEqual([made.root, made.path, made.cwd, made.branch], [place(root), place(at), place(at), 'my-try'])
  assert.equal(readFileSync(join(at, 'a.txt'), 'utf8').trim(), 'one')
  assert.equal(git('status', '--porcelain').includes('.claude'), false)
  // Known from the file, by what the page names; not by a place that only looks like it.
  startFarWorktrees(file)
  assert.equal(madeFarWorktree(place(root), place(at), 'other'), null)
  assert.equal(madeFarWorktree(root, at, 'my-try'), null)
  assert.equal(madeFarWorktree(place(root).replace('box', 'other'), place(at).replace('box', 'other'), 'my-try'), null)
  const tree = madeFarWorktree(place(root), place(at), 'my-try')
  assert.ok(tree)

  writeFileSync(join(at, 'note.txt'), 'mine\n')
  assert.deepEqual(await farWorktreeState(tree, []), { changes: ['note.txt'], ignored: [], unmerged: false })
  assert.deepEqual(await farWorktreeLinks(tree), [])
  assert.deepEqual(await removeFarWorktree(tree, { discardChanges: false, dropBranch: true }, []), { ok: false, reason: 'changes' })
  assert.ok(existsSync(join(at, 'note.txt')))

  // Another one put in its place since is neither looked into nor deleted.
  renameSync(at, join(dir, 'aside'))
  git('worktree', 'prune')
  git('worktree', 'add', '-q', '-f', at, 'my-try')
  assert.deepEqual(await farWorktreeState(tree, []), { changes: [], ignored: [], unmerged: null, kept: 'other' })
  assert.equal((await removeFarWorktree(tree, { discardChanges: true, dropBranch: true }, [])).ok, false)
  assert.ok(existsSync(join(at, 'a.txt')))
  // Nor is a branch of that name, once nothing is there.
  git('worktree', 'remove', at)
  assert.deepEqual(await farWorktreeState(tree, []), { changes: [], ignored: [], unmerged: null })
  assert.deepEqual(await removeFarWorktree(tree, { discardChanges: true, dropBranch: true }, []), { ok: true, branch: 'kept' })
  assert.equal(branches(), 'main,my-try')
  assert.equal(madeFarWorktree(place(root), place(at), 'my-try'), null)
  assert.equal(readFileSync(file, 'utf8'), '[]')

  // On a branch that was there: deleted with what the person let go, and its branch stays.
  const on = await createFarWorktree(place(root), { branch: 'my-try' }, undefined)
  assert.ok(on.ok && on.keepsBranch)
  writeFileSync(join(dir, 'making', '.claude', 'worktrees', 'my-try', 'note.txt'), 'mine\n')
  assert.deepEqual(await removeFarWorktree(madeFarWorktree(on.root, on.path, on.branch)!, { discardChanges: true, dropBranch: true }, []), { ok: true, branch: 'kept' })
  assert.equal(existsSync(join(root, '.claude', 'worktrees', 'my-try')), false)
  assert.equal(branches(), 'main,my-try')
  // And one made for the session goes with its branch.
  const own = await createFarWorktree(place(root), { name: 'own' }, undefined)
  assert.ok(own.ok)
  assert.deepEqual(await removeFarWorktree(madeFarWorktree(own.root, own.path, own.branch)!, { discardChanges: false, dropBranch: true }, []), { ok: true, branch: 'deleted' })
  assert.equal(branches(), 'main,my-try')
})

test('one that another session there works in is kept, by any path, and when that cannot be told', async () => {
  there = real
  const root = repository('shared')
  startFarWorktrees(join(dir, 'shared.json'))
  const own = await createFarWorktree(place(root), { name: 'both' }, undefined)
  assert.ok(own.ok)
  const at = join(root, '.claude', 'worktrees', 'both')
  const tree = madeFarWorktree(own.root, own.path, own.branch)!
  const link = join(dir, 'to-shared')
  symlinkSync(root, link, 'junction')
  const round = join(dir, 'round')
  symlinkSync(join(dir, 'round-too'), round, 'junction')
  symlinkSync(round, join(dir, 'round-too'), 'junction')
  const beside = place(join(link, '.claude', 'worktrees', 'both', 'src'))
  mkdirSync(join(at, 'src'))
  const none = { changes: [], ignored: [], unmerged: null }
  const all = { discardChanges: true, dropBranch: true }
  for (const [folder, kept] of [[beside, 'used'], [place(at), 'used'], [place(round), 'unsure']] as const) {
    assert.deepEqual(await farWorktreeState(tree, [folder]), { ...none, kept }, folder)
    assert.deepEqual(await removeFarWorktree(tree, all, [folder]), { ok: false, reason: 'used' }, folder)
    assert.deepEqual(await checkFarArchived(tree, [folder]), { reason: 'other' }, folder)
    assert.ok(existsSync(join(at, 'a.txt')))
  }
  // Not one elsewhere in the repository, one that is gone, or one of another machine or this one.
  const elsewhere = [place(root), place(link), place(join(dir, 'nowhere')), beside.replace('box', 'other'), at]
  assert.equal((await farWorktreeState(tree, elsewhere)).kept, undefined)
  assert.deepEqual(await removeFarWorktree(tree, all, elsewhere), { ok: true, branch: 'deleted' })
  assert.equal(existsSync(at), false)
})

test('one taken away there is found gone and made again where it was, known by a new mark', async () => {
  there = real
  const root = repository('again')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  startFarWorktrees(join(dir, 'again.json'))
  const own = await createFarWorktree(place(root), { name: 'back' }, undefined)
  assert.ok(own.ok)
  const at = join(root, '.claude', 'worktrees', 'back')
  const tree = { root: own.root, path: own.path, branch: own.branch }
  const before = madeFarWorktree(own.root, own.path, own.branch)!
  assert.equal((await missingFarFolders([own.path, place(root)])).length, 0)
  const refused = await makeFarWorktreeAgain(tree)
  assert.ok(!refused.ok && /there already/.test(refused.error))

  git('worktree', 'remove', at)
  assert.deepEqual(await missingFarFolders([own.path, place(root)]), [own.path])
  // Out of reach nothing new is known, so what was said last holds.
  there = null
  made.at(-1)!.cut()
  await wait()
  assert.deepEqual(await missingFarFolders([own.path, place(root)]), [own.path])
  there = real
  assert.deepEqual(await makeFarWorktreeAgain(tree), { ok: true })
  assert.equal(readFileSync(join(at, 'a.txt'), 'utf8').trim(), 'one')
  assert.equal((await missingFarFolders([own.path])).length, 0)
  const after = madeFarWorktree(own.root, own.path, own.branch)!
  assert.notEqual(after.mark, before.mark)
  assert.equal((await farWorktreeState(after, [])).kept, undefined)
  // One that was there before its session is not taken for one the app made.
  git('worktree', 'add', '-q', '-b', 'theirs', join(dir, 'theirs'))
  git('worktree', 'remove', join(dir, 'theirs'))
  assert.deepEqual(await makeFarWorktreeAgain({ root: place(root), path: place(join(dir, 'theirs')), branch: 'theirs', existing: true }), { ok: true })
  assert.equal(madeFarWorktree(place(root), place(join(dir, 'theirs')), 'theirs'), null)
  git('worktree', 'remove', at)
  git('branch', '-D', own.branch)
  const lost = await makeFarWorktreeAgain(tree)
  assert.ok(!lost.ok && /is not there either/.test(lost.error))
})

test('an archived worktree there goes only as one here would, and by its own mark', async () => {
  there = real
  const root = repository('put-away')
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  git(root, 'init', '-q', '--bare', join(dir, 'put-away.git'))
  git(root, 'remote', 'add', 'origin', join(dir, 'put-away.git'))
  git(root, 'push', '-q', 'origin', 'main')
  const head = git(root, 'rev-parse', 'HEAD')
  startFarWorktrees(join(dir, 'put-away.json'))
  const make = async (options: Parameters<typeof createFarWorktree>[1]) => {
    const one = await createFarWorktree(place(root), options, undefined)
    assert.ok(one.ok, JSON.stringify(one))
    return { tree: madeFarWorktree(one.root, one.path, one.branch)!, at: join(root, '.claude', 'worktrees', slashed(one.path).split('/').at(-1)!) }
  }
  const a = await make({ name: 'a' })
  assert.deepEqual(await checkFarArchived(a.tree, []), { head })
  writeFileSync(join(a.at, 'note.txt'), 'mine\n')
  assert.deepEqual(await checkFarArchived(a.tree, []), { reason: 'changes' })
  assert.deepEqual(await cleanFarArchived(a.tree, [], head, true), { removed: false, branchDeleted: false })
  rmSync(join(a.at, 'note.txt'))
  git(a.at, 'commit', '-q', '--allow-empty', '-m', 'only here')
  assert.deepEqual(await checkFarArchived(a.tree, []), { reason: 'unpushed' })
  assert.deepEqual(await cleanFarArchived(a.tree, [], git(a.at, 'rev-parse', 'HEAD'), true), { removed: false, branchDeleted: false })
  git(a.at, 'reset', '-q', '--hard', head)
  // Another session works in it, by another name of the folder; one on another machine says nothing of it.
  const other = join(dir, 'other-name')
  symlinkSync(a.at, other, 'junction')
  assert.deepEqual(await checkFarArchived(a.tree, [place(other)]), { reason: 'other' })
  assert.deepEqual(await cleanFarArchived(a.tree, [place(other)], head, false), { removed: false, branchDeleted: false })
  assert.deepEqual(await checkFarArchived(a.tree, [place(other).replace('box', 'other'), root]), { head })
  assert.ok(existsSync(join(a.at, 'a.txt')))

  // Out of reach it is neither gone nor kept.
  there = null
  made.at(-1)!.cut()
  await wait()
  assert.equal(await checkFarArchived(a.tree, []), 'apart')
  assert.equal(await cleanFarArchived(a.tree, [], head, false), 'apart')
  there = real
  assert.deepEqual(await cleanFarArchived(a.tree, [], '0'.repeat(40), false), { removed: false, branchDeleted: false })
  assert.deepEqual(await cleanFarArchived(a.tree, [], head, false), { removed: true, branchDeleted: false })
  assert.equal(existsSync(a.at), false)
  assert.equal(madeFarWorktree(a.tree.root, a.tree.path, a.tree.branch), null)
  // Gone already, as when the answer was lost.
  assert.equal(await checkFarArchived(a.tree, []), null)

  // Its branch goes when what it held went in, but one that was there before stays.
  const b = await make({ name: 'b' })
  assert.deepEqual(await cleanFarArchived(b.tree, [], head, true), { removed: true, branchDeleted: true })
  const c = await make({ branch: a.tree.branch })
  assert.deepEqual(await cleanFarArchived(c.tree, [], head, true), { removed: true, branchDeleted: false })

  // Another one in its place is not the app's.
  const d = await make({ name: 'd' })
  git(root, 'worktree', 'remove', d.at)
  git(root, 'worktree', 'add', '-q', d.at, d.tree.branch)
  assert.deepEqual(await checkFarArchived(d.tree, []), { reason: 'other' })
  assert.deepEqual(await cleanFarArchived(d.tree, [], head, true), { removed: false, branchDeleted: false })
  assert.ok(existsSync(join(d.at, 'a.txt')))
})

test('one is made on a pull request there, at the commit it was seen at, and its branch stays', async () => {
  there = real
  const root = repository('pulls')
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const remote = join(dir, 'pulls.git')
  git('init', '-q', '--bare', remote)
  git('remote', 'add', 'origin', remote)
  const head = git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'theirs')
  git('push', '-q', 'origin', `${head}:refs/pull/8/head`)
  const pr = { number: 8, title: 'Theirs', state: 'open' as const, url: 'https://github.com/example/app/pull/8', branch: 'main', fork: true, repo: 'example/app' }
  const other = await createFarWorktree(place(root), {}, undefined, { ...pr, head: git('rev-parse', 'HEAD') })
  assert.deepEqual(other, { ok: false, error: 'The pull request changed while it was fetched. Try again.' })
  const made = await createFarWorktree(place(root), { pullRequest: '#8' }, undefined, { ...pr, head })
  assert.ok(made.ok, JSON.stringify(made))
  const at = join(root, '.claude', 'worktrees', 'pr-8')
  assert.deepEqual([made.path, made.branch, made.keepsBranch, 'mark' in made], [place(at), 'pr-8', true, false])
  assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: at, encoding: 'utf8', windowsHide: true }).trim(), head)
  const tree = madeFarWorktree(made.root, made.path, made.branch)
  assert.ok(tree)
  assert.deepEqual(await removeFarWorktree(tree, { discardChanges: false, dropBranch: true }, []), { ok: true, branch: 'kept' })
  assert.ok(git('branch', '--list', 'pr-8').includes('pr-8'))
})

test('a command runs there before a worktree is deleted, and says how it ended', async () => {
  const root = repository('archived')
  await assert.rejects(farRepoFile(place(root)), /not connected/)
  there = real
  assert.equal(await farRepoFile(place(root)), null)
  writeFileSync(join(root, 'oyakata.yaml'), 'scripts:\n  archive: echo bye\n')
  assert.match((await farRepoFile(place(root))) ?? '', /archive: echo bye/)

  const made = await createFarWorktree(place(root), { name: 'done' }, undefined)
  assert.ok(made.ok)
  const tree = madeFarWorktree(made.root, made.path, made.branch)!
  const node = (script: string) => `node -e '${script}'`
  const told = node('require("fs").writeFileSync("../told.txt", [process.env.OYAKATA_WORKTREE_NAME, process.cwd() === process.env.OYAKATA_WORKTREE_PATH].join())')
  // Windows PowerShell takes the double quotes out of what it gives a program.
  assert.deepEqual(await runFarArchive(tree, process.platform === 'win32' ? told.replaceAll('"', '\\"') : told, 30_000).ended, { ok: true })
  assert.equal(readFileSync(join(root, '.claude', 'worktrees', 'told.txt'), 'utf8'), 'done,true')
  const failed = await runFarArchive(tree, 'echo why; exit 3', 30_000).ended
  assert.ok(!failed.ok && failed.why === 'failed' && failed.code === 3 && failed.output === 'why', JSON.stringify(failed))
  const long = runFarArchive(tree, node('setTimeout(() => 0, 60000)'), 30_000)
  await wait(1500)
  long.stop()
  const stopped = await long.ended
  assert.ok(!stopped.ok && stopped.why === 'stopped', JSON.stringify(stopped))
  // Stopped as soon as it is asked for, it is not started.
  const never = runFarArchive(tree, node('require("fs").writeFileSync("../never.txt", "")').replaceAll('"', process.platform === 'win32' ? '\\"' : '"'), 30_000)
  never.stop()
  assert.deepEqual(await never.ended, { ok: false, why: 'stopped', output: '' })
  assert.ok(!existsSync(join(root, '.claude', 'worktrees', 'never.txt')))
  // For one that is not the app's any more, nothing runs.
  assert.deepEqual(await runFarArchive({ ...tree, mark: 'another' }, 'exit 3', 30_000).ended, { ok: true })
})

test('what is asked of a picked folder is answered though the sessions change meanwhile', async () => {
  const root = repository('picked')
  there = real
  const asked = listFarWorktrees(place(root))
  setFarFolders([], [])
  assert.deepEqual(await asked, { root: place(root), rootBranch: 'main', worktrees: [] })
  assert.deepEqual(await askMachine(root, 'worktrees:list', (path) => [path]), { ok: false, why: 'failed', message: 'Not a folder on another machine' })
  // With nothing asked, and no session there, it goes.
  setFarFolders([], [])
  assert.deepEqual(await made[0]!.program.ended, { code: null })
})

test('only a folder of a session there is asked about, and only what can be asked', async () => {
  const root = repository('mine')
  const other = repository('other')
  there = real
  setFarFolders([place(root)], [])
  for (const folder of [place(other), place(dir), `${place(root)}-two`, 'ssh://elsewhere/home/me', `${place(root)}/../other`]) {
    assert.deepEqual(await askFar(folder, 'changes:list'), { ok: false, why: 'failed', message: 'Not in a folder of a session' })
  }
  assert.equal(made.length, 0)
  const refused = await askFar(place(root), 'changes:publish-repository', (path) => [path, '', {}])
  assert.ok(!refused.ok && refused.why === 'failed')
  // Were the app to ask about another folder all the same, or for a path that leaves this one, it is refused there.
  const said: FarFolderMessage[] = []
  const serve = real((message) => said.push(message))
  serve({ allow: { folders: [root], trusted: [root], inside: {} } })
  serve({ n: 1, call: 'changes:list', args: [other] })
  serve({ n: 2, call: 'changes:diff', args: [root, 'uncommitted', '../other/a.txt'] })
  serve({ n: 3, call: 'changes:repositories', args: [[dir]] })
  serve({ n: 4, call: 'constructor', args: [] })
  for (let i = 0; i < 100 && said.length < 4; i++) await wait(50)
  const results = Object.fromEntries(said.flatMap((m) => ('part' in m ? [[m.n, JSON.parse(m.part)]] : [])))
  assert.deepEqual(results[1], { ok: true, value: { uncommitted: [], committed: [], base: null } })
  assert.deepEqual(results[2], { ok: true, value: null })
  assert.deepEqual(results[3], { ok: true, value: {} })
  assert.equal(results[4].ok, false)
})

test('a link that leads out of the folder is not read through', { skip: process.platform === 'win32' }, async () => {
  const root = repository('linked')
  writeFileSync(join(dir, 'secret.txt'), 'secret\n')
  symlinkSync(join(dir, 'secret.txt'), join(root, 'link.txt'))
  there = real
  setFarFolders([place(root)], [])
  const answer = await askFar(place(root), 'changes:diff', (path) => [path, 'uncommitted', 'link.txt'])
  assert.ok(answer.ok)
  assert.doesNotMatch(JSON.stringify(answer.value), /secret\\n|"secret"/)
})

test('the repositories in a folder that is in none are places there, and can be asked about', async () => {
  const web = repository(join('shop', 'web'))
  const shop = join(dir, 'shop')
  there = real
  setFarFolders([place(shop)], [])
  assert.deepEqual(await farRepositoriesInside(place(shop)), [place(web)])
  const answer = await askFar<BranchChanges>(place(web), 'changes:list')
  assert.ok(answer.ok && answer.value.uncommitted.length === 2)
  // The worker started again is told of them.
  made[0]!.cut()
  await wait()
  const again = await askFar<BranchChanges>(place(web), 'changes:list')
  assert.ok(again.ok && again.value.uncommitted.length === 2)
  assert.equal(made.length, 2)
})

test('a connection cut answers everything that waits at once, and one that never answers is not tried for ever', async () => {
  setFarFolders([place('/home/me/app')], [])
  told = 0
  there = (say) => (request) => 'call' in request && request.call === 'changes:operation' && say({ n: request.n, part: '{"ok":true,"value":null}', last: true })
  assert.deepEqual(await askFar(place('/home/me/app'), 'changes:operation'), { ok: true, value: null })
  const both = Promise.all([askFar(place('/home/me/app'), 'changes:list'), askFar(place('/home/me/app'), 'changes:commits')])
  made[0]!.cut()
  assert.deepEqual(await both, [{ ok: false, why: 'apart' }, { ok: false, why: 'apart' }])
  assert.equal(told, 1)
  for (let i = 0; i < 8; i++) {
    const asked = askFar(place('/home/me/app'), 'changes:list')
    made.at(-1)!.cut()
    assert.deepEqual(await asked, { ok: false, why: 'apart' })
    await wait(5)
  }
  assert.equal(made.length, 6)
  assert.equal(told, 1)
  farFoldersReached(box)
  void askFar(place('/home/me/app'), 'changes:list')
  assert.equal(made.length, 7)
})

test('one that never answered is tried again after a rest, longer each time, and one that answers then goes on as before', async (t) => {
  setFarFolders([place('/home/me/app')], [])
  setFarWatched(() => true)
  told = 0
  t.after(() => setFarWatched(() => false))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const turns = async () => { for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done)) }
  const ask = () => askFar(place('/home/me/app'), 'changes:operation')
  const fail = async () => {
    const asked = ask()
    made.at(-1)!.cut()
    assert.deepEqual(await asked, { ok: false, why: 'apart' })
  }
  there = () => () => {}
  for (let i = 0; i < 5; i++) await fail()
  assert.deepEqual([await ask(), made.length, told], [{ ok: false, why: 'apart' }, 5, 0])
  // What is shown is looked at again then.
  t.mock.timers.tick(60_000)
  assert.equal(told, 1)
  await fail()
  t.mock.timers.tick(60_000)
  assert.deepEqual([await ask(), made.length], [{ ok: false, why: 'apart' }, 6])
  t.mock.timers.tick(60_000)
  assert.equal(told, 2)
  there = (say) => (request) => 'call' in request && say({ n: request.n, part: '{"ok":true,"value":null}', last: true })
  const well = ask()
  await turns()
  assert.deepEqual([await well, made.length], [{ ok: true, value: null }, 7])
})

test('one that ssh could not get to is tried again each time something is asked, and what is shown is looked at after a rest too', async (t) => {
  setFarFolders([place('/home/me/app')], [])
  setFarWatched(() => true)
  told = 0
  t.after(() => setFarWatched(() => false))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ask = () => askFar(place('/home/me/app'), 'changes:operation')
  const fail = async (says: string) => {
    const asked = ask()
    made.at(-1)!.cut(says)
    assert.deepEqual(await asked, { ok: false, why: 'apart' })
  }
  there = () => () => {}
  for (let i = 0; i < 7; i++) await fail('ssh: connect to host box port 22: Network is unreachable\n')
  assert.deepEqual([made.length, told], [7, 0])
  t.mock.timers.tick(4 * 60_000)
  assert.equal(told, 1)
  // It can be got to again.
  there = (say) => (request) => 'call' in request && say({ n: request.n, part: '{"ok":true,"value":null}', last: true })
  assert.deepEqual([await ask(), made.length], [{ ok: true, value: null }, 8])
  t.mock.timers.tick(20 * 60_000)
  assert.equal(told, 1)
  // Turned away, or stopped there, it rests as before.
  made.at(-1)!.cut()
  await new Promise((done) => setImmediate(done))
  await new Promise((done) => setImmediate(done))
  there = () => () => {}
  for (let i = 0; i < 5; i++) await fail(i % 2 ? 'me@box: Permission denied (publickey).\n' : 'oyakata: the connection timed out\n')
  const { length } = made
  assert.deepEqual([await ask(), made.length], [{ ok: false, why: 'apart' }, length])
})

test('a long answer comes whole, and a short one asked for after it goes between its pieces', async () => {
  const long = 'é"\\\n😀'.repeat(200_000)
  const order: string[] = []
  there = (say) => serveFolders({ long: async () => long, short: async () => 'short' }, say)
  setFarFolders([place('/home/me/app')], [])
  const [a, b] = await Promise.all([
    askFar(place('/home/me/app'), 'long').then((answer) => (order.push('long'), answer)),
    askFar(place('/home/me/app'), 'short').then((answer) => (order.push('short'), answer)),
  ])
  assert.ok(a.ok && a.value === long)
  assert.deepEqual(b, { ok: true, value: 'short' })
  assert.deepEqual(order, ['short', 'long'])
})

test('a piece of a file is no longer than a piece, however it is cut up', async () => {
  const root = repository('pieces')
  setFarFolders([place(root)], [])
  there = (say) => (request) => {
    if ('n' in request) for (let i = 0; i < 4; i++) say({ n: request.n, part: 'x'.repeat(100_000) })
  }
  farFoldersReached(box)
  assert.deepEqual(await askFar(place(root), 'files:piece'), { ok: false, why: 'apart' })
})

test('a folder that is watched tells of its changes, by its place', async () => {
  const changed: string[] = []
  onFarFolderChanged((folder) => changed.push(folder))
  let change = () => {}
  there = (say) => serveFolders({ watch: (tell) => ((change = tell), true) }, say)
  setFarFolders([place('/home/me/app')], [])
  assert.deepEqual(await askFar(place('/home/me/app'), 'watch'), { ok: true, value: true })
  change()
  await wait()
  assert.deepEqual(changed, [place('/home/me/app')])
})

test('what the page asks for is done there, once, and a cut says that it may have been', async () => {
  const handlers = new Map<string, (e: unknown, ...args: unknown[]) => Promise<unknown>>()
  registerChangesIpc({ handle: (name: string, handler: never) => handlers.set(name, handler) } as never, async (path) => { trashed.push(path) })
  const trashed: string[] = []
  const page = { once: () => {}, send: () => {} }
  const invoke = (name: string, ...args: unknown[]) => handlers.get(name)!({ sender: page }, ...args)
  const root = repository('acted')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim()
  git('config', 'user.name', 't')
  git('config', 'user.email', 't@example.com')
  there = real
  setFarFolders([place(root)], [])
  assert.equal(await invoke('changes:stage', place(root), true, 'a.txt', undefined, false), 'ok')
  const state = (await invoke('changes:publish-state', place(root), 'commit')) as { commitRevision: string; staged: string[] }
  assert.deepEqual(state.staged, ['a.txt'])
  // Asked about first, by its place there.
  assert.equal(((await invoke('changes:commit', place(root), state.commitRevision, 'From here')) as { trust?: string }).trust, place(root))
  setFarFolders([place(root)], [place(root)])
  assert.deepEqual(await invoke('changes:commit', place(root), state.commitRevision, 'From here'), { ok: true })
  assert.equal(git('log', '-1', '--format=%s'), 'From here')
  // Whose email a commit there gets is that machine's to say.
  assert.equal(await invoke('changes:commit-email', place(root)), null)
  git('config', 'user.email', 'private@example.com')
  assert.deepEqual(await invoke('changes:commit-email', place(root)), { email: 'private@example.com', usual: 't@example.com' })
  // Asked for again with what was shown before, it is not done twice.
  assert.equal(((await invoke('changes:commit', place(root), state.commitRevision, 'From here')) as { ok: boolean }).ok, false)
  // An agent at work there is known by its folder there; one here, or on another machine, is not in the way.
  const other = place(root).replace('box', 'other')
  assert.deepEqual(await invoke('changes:switch', place(root), 'two', true, [place(root), root], false), { ok: false, error: 'agents-at-work' })
  assert.deepEqual(await invoke('changes:switch', place(root), 'two', true, [root, other], false), { ok: true })
  assert.deepEqual(await invoke('folder:head', place(root)), { branch: 'two' })
  assert.equal(git('symbolic-ref', '--short', 'HEAD'), 'two')

  // All at once: a new file is deleted there, where there is no trash.
  writeFileSync(join(root, 'a.txt'), 'edited there\n')
  writeFileSync(join(root, 'fresh.txt'), 'new\n')
  const [edited, fresh] = (await invoke('changes:stamps', place(root), ['a.txt', 'fresh.txt'])) as string[]
  assert.deepEqual(await invoke('changes:discard-all', place(root), [{ path: 'a.txt', stamp: edited }, { path: 'fresh.txt', untracked: true, stamp: fresh }]), { done: 2, failed: [], filtered: [] })
  assert.equal(git('status', '--porcelain', 'a.txt', 'fresh.txt'), '')
  writeFileSync(join(root, 'fresh.txt'), 'new\n')
  assert.deepEqual(await invoke('changes:stage-all', place(root), true, [{ path: 'fresh.txt' }]), { done: 1, failed: [], filtered: [] })
  assert.equal(git('diff', '--cached', '--name-only'), 'fresh.txt')
  assert.deepEqual(trashed, [])

  const cut = invoke('changes:push', place(root), 'x') as Promise<{ ok: boolean; error: string }>
  made.at(-1)!.cut()
  const answer = await cut
  assert.equal(answer.ok, false)
  assert.match(answer.error, /was cut off before it answered/)
})
