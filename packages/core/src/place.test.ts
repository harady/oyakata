import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isHere, isOverSsh, isPlaceIn, machineKey, parsePlace, placePlatform, placeText, usableMachineName, wslFolderOf, wslPathOnWindows } from './place.ts'
import { isFolderIn } from './worktrees.ts'
import { folderTrustedHere } from './settings.ts'
import { usableProjectFolder } from './repositoryPreferences.ts'
import { isNetworkPath } from './terminalLinks.ts'

test('a folder in WSL is known by its path as Windows writes it', () => {
  const at = (path: string) => { const found = wslFolderOf(path); return found && placeText(found.machine, found.path) }
  assert.equal(at('\\\\wsl.localhost\\Ubuntu\\home\\me\\my app'), 'wsl://Ubuntu/home/me/my app')
  assert.equal(at('\\\\wsl$\\Ubuntu-24.04\\srv\\'), 'wsl://Ubuntu-24.04/srv')
  assert.equal(at('//WSL.LOCALHOST/Ubuntu/home'), 'wsl://Ubuntu/home')
  assert.equal(at('\\\\?\\UNC\\wsl.localhost\\Ubuntu\\home'), 'wsl://Ubuntu/home')
  assert.equal(at('\\\\wsl.localhost\\Ubuntu'), 'wsl://Ubuntu/')
  assert.equal(at('\\\\wsl.localhost\\Ubuntu\\mnt\\c\\work'), 'wsl://Ubuntu/mnt/c/work')
  for (const other of ['C:\\work', '/home/me', 'wsl://Ubuntu/home', '\\\\host\\share', '\\\\wsl.localhost', '\\\\wsl.localhost.example.com\\Ubuntu\\x', '\\\\wsl.localhost\\-d\\x', '\\\\wsl.localhost\\Ubuntu\\..\\x']) assert.equal(at(other), null, other)
  for (const path of ['\\\\wsl.localhost\\Ubuntu\\home\\me\\my app', '\\\\wsl.localhost\\Ubuntu-24.04\\srv']) assert.equal(wslPathOnWindows(at(path)!), path)
  for (const other of ['C:\\work', '/home/me', 'ssh://box/home/me', 'ftp://box/x']) assert.equal(wslPathOnWindows(other), null, other)
})

test('a plain path is this computer, as it always was', () => {
  for (const path of ['C:\\work\\app', '/home/me/app', 'D:/x']) {
    assert.deepEqual(parsePlace(path), { machine: null, path })
    assert.equal(isHere(path), true)
    assert.equal(machineKey(path), 'local')
    assert.equal(placeText(null, path), path)
  }
})

test('a place on another machine: its kind, name and path, and back to the same text', () => {
  assert.deepEqual(parsePlace('wsl://Ubuntu-24.04/home/me/app'), { machine: { kind: 'wsl', name: 'Ubuntu-24.04' }, path: '/home/me/app' })
  assert.deepEqual(parsePlace('ssh://box/home/me'), { machine: { kind: 'ssh', name: 'box' }, path: '/home/me' })
  // A Windows machine keeps its drive first.
  assert.deepEqual(parsePlace('ssh://pc/C:/Users/me/app'), { machine: { kind: 'ssh', name: 'pc' }, path: 'C:/Users/me/app' })
  assert.equal(placeText({ kind: 'ssh', name: 'pc' }, 'C:\\Users\\me\\app'), 'ssh://pc/C:/Users/me/app')
  assert.equal(placeText({ kind: 'wsl', name: 'Ubuntu' }, '/home/me'), 'wsl://Ubuntu/home/me')
  // A name with characters a URL would not keep is written so it reads back the same.
  const odd = { kind: 'ssh' as const, name: 'me@box:2222' }
  assert.equal(placeText(odd, '/srv'), 'ssh://me%40box%3A2222/srv')
  assert.deepEqual(parsePlace(placeText(odd, '/srv')), { machine: odd, path: '/srv' })
  assert.deepEqual(parsePlace('ssh://box'), { machine: { kind: 'ssh', name: 'box' }, path: '/' })
  assert.equal(machineKey('wsl://Ubuntu/home'), 'wsl:Ubuntu')
  assert.equal(isHere('ssh://box/home'), false)
  assert.deepEqual(['ssh://box/home', 'wsl://Ubuntu/home', '/home/me'].map(isOverSsh), [true, false, false])
})

test('a head not known, or a name that ssh or wsl.exe would read as something else, is not a place', () => {
  for (const text of ['http://example.com/x', 'ftp://box/x', 'ssh://-oProxyCommand=x/home', 'ssh:///home', 'wsl://a%20b/x', 'ssh://%E0%A4%A/x', 'ssh://a;b/x', 'ssh://box/home\nx', 'ssh://box/home/me/../root', 'wsl://u/./x', 'ssh://pc/C:/Users/..']) {
    assert.equal(parsePlace(text), null, text)
    assert.equal(machineKey(text), null, text)
  }
  assert.equal(usableMachineName('box'), true)
  assert.equal(usableMachineName('-x'), false)
  assert.equal(usableMachineName(''), false)
})

test('folders on different machines are never one in the other; on one machine, as before', () => {
  assert.equal(isPlaceIn('C:\\Work\\App\\src', 'c:/work/app'), true)
  assert.equal(isPlaceIn('/home/me/app', '/home/me'), true)
  assert.equal(isPlaceIn('/home/me/application', '/home/me/app'), false)
  assert.equal(isPlaceIn('wsl://Ubuntu/home/me/app', 'wsl://Ubuntu/home/me'), true)
  assert.equal(isPlaceIn('wsl://Ubuntu/home/me', '/home/me'), false)
  assert.equal(isPlaceIn('/home/me', 'wsl://Ubuntu/home/me'), false)
  assert.equal(isPlaceIn('wsl://Ubuntu/home/me', 'wsl://Debian/home/me'), false)
  assert.equal(isPlaceIn('ssh://box/home/me', 'wsl://box/home/me'), false)
  assert.equal(isPlaceIn('wsl://Ubuntu-24.04/x', 'wsl://Ubuntu'), false)
  assert.equal(isPlaceIn('http://x/y', 'http://x'), false)
  // The worktree comparisons go the same way.
  assert.equal(isFolderIn('ssh://box/home/me/app/.claude/worktrees/a', 'ssh://box/home/me/app'), true)
  assert.equal(isFolderIn('/home/me/app/.claude/worktrees/a', 'ssh://box/home/me/app'), false)
})

test('trust given on one machine is not trust on another', () => {
  const settings = { trustedFolders: ['/home/me', 'wsl://Ubuntu/home/me'] }
  assert.equal(folderTrustedHere(settings, '/home/me/app'), true)
  assert.equal(folderTrustedHere(settings, 'wsl://Ubuntu/home/me/app'), true)
  assert.equal(folderTrustedHere(settings, 'wsl://Debian/home/me/app'), false)
  assert.equal(folderTrustedHere(settings, 'ssh://box/home/me/app'), false)
  assert.equal(folderTrustedHere({ trustedFolders: ['wsl://Ubuntu/home/me'] }, '/home/me/app'), false)
  assert.equal(folderTrustedHere({ trustedFolders: ['wsl://Ubuntu/home/me'] }, 'wsl://Ubuntu/home/me/../root'), false)
  assert.equal(folderTrustedHere({ trustedFolders: ['ftp://x'] }, 'ftp://x/a'), false)
})

test('a project keeps its other folders on another machine, and another machine is never looked at here', () => {
  assert.equal(usableProjectFolder('wsl://Ubuntu/home/me/api'), true)
  assert.equal(usableProjectFolder('ssh://pc/C:/Users/me/api'), true)
  assert.equal(usableProjectFolder('ssh://box'), true)
  assert.equal(usableProjectFolder('ftp://box/home'), false)
  assert.equal(usableProjectFolder('C:\\work\\api'), true)
  assert.equal(usableProjectFolder('work/api'), false)
  for (const path of ['wsl://Ubuntu/home/me', 'ssh://box/x', '\\\\host\\share']) assert.equal(isNetworkPath(path), true, path)
  for (const path of ['C:\\work', '/home/me', 'src/app.ts']) assert.equal(isNetworkPath(path), false, path)
})

test('another machine\'s system is told by its paths', () => {
  assert.equal(placePlatform('C:\\work', 'win32'), 'win32')
  assert.equal(placePlatform('/home/me', 'darwin'), 'darwin')
  for (const place of ['ssh://pc/C:/Users/me', 'ssh://pc/d:', placeText({ kind: 'ssh', name: 'pc' }, '\\\\server\\share')]) assert.equal(placePlatform(place, 'linux'), 'win32', place)
  for (const place of ['ssh://box/home/me', 'ssh://box', 'wsl://Ubuntu/mnt/c']) assert.equal(placePlatform(place, 'win32'), 'linux', place)
})

test('the side panel shows the folders of the session\'s machine only, whose case is its own', async () => {
  const { viewableFolders } = await import('./projectFolders.ts')
  const { projectKey } = await import('./projects.ts')
  assert.deepEqual(viewableFolders({ trustedFolders: ['/home/me'], repositoryPreferences: [{ folder: '/home/me/web', folders: ['/home/me/api', 'wsl://Ubuntu/home/me/api'] }] }, { cwd: '/home/me/web' }), ['/home/me/web', '/home/me/api'])
  assert.deepEqual(viewableFolders(undefined, { cwd: 'wsl://Ubuntu/home/me/web' }), ['wsl://Ubuntu/home/me/web'])
  // Linux keeps case, from Windows too; a Windows machine folds it, from Linux too.
  assert.notEqual(projectKey('wsl://Ubuntu/home/me/App', 'win32'), projectKey('wsl://Ubuntu/home/me/app', 'win32'))
  assert.equal(projectKey('ssh://pc/C:/Users/Me/App', 'linux'), projectKey('ssh://pc/C:/Users/me/app', 'linux'))
  assert.equal(projectKey('C:\\Work\\App', 'win32'), 'c:/work/app')
  assert.equal(projectKey('/home/me/App', 'linux'), '/home/me/App')
})
