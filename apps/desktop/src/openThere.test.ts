import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addressThere, editorOpens, fileManagerOpens } from './shared/openThere.ts'

test('an editor made on VS Code opens a folder of another machine by an address that names the machine', () => {
  const at = (place: string) => addressThere('vscode', place)
  assert.equal(at('wsl://Ubuntu-24.04/home/me/my app'), 'vscode://vscode-remote/wsl%2BUbuntu-24.04/home/me/my%20app?windowId=_blank')
  assert.equal(at('ssh://box/home/me/app'), 'vscode://vscode-remote/ssh-remote%2Bbox/home/me/app?windowId=_blank')
  assert.equal(at('ssh://me%40box.example/srv/a%23b'.replace('%23', '#')), 'vscode://vscode-remote/ssh-remote%2Bme%40box.example/srv/a%23b?windowId=_blank')
  assert.equal(at('ssh://pc/C:/Users/me/app'), 'vscode://vscode-remote/ssh-remote%2Bpc/C%3A/Users/me/app?windowId=_blank')
  for (const other of ['C:\\work', '/home/me', 'ftp://box/x']) assert.equal(at(other), null, other)
})

test('a file of another machine is opened at a line, and at its first when none is named', () => {
  assert.equal(addressThere('vscode', 'wsl://Ubuntu/home/me/my app/a.ts', { line: 12, column: 3 }), 'vscode://vscode-remote/wsl%2BUbuntu/home/me/my%20app/a.ts:12:3')
  assert.equal(addressThere('cursor', 'ssh://pc/C:/work/a.ts', { line: 1 }), 'cursor://vscode-remote/ssh-remote%2Bpc/C%3A/work/a.ts:1')
})

test('a host whose name an address would change is given in the form that keeps it', () => {
  const host = (name: string) => {
    const written = /ssh-remote%2B([0-9a-f]+)\//.exec(addressThere('vscode', `ssh://${encodeURIComponent(name)}/srv`)!)![1]!
    return JSON.parse(Buffer.from(written, 'hex').toString('utf8')) as unknown
  }
  assert.deepEqual(host('Box'), { hostName: 'Box' })
  assert.deepEqual(host('Me@box'), { hostName: 'box', user: 'Me' })
  assert.deepEqual(host('a+b'), { hostName: 'a+b' })
})

test('only what goes to the folder is offered for it', () => {
  for (const [place, files, zed] of [['C:\\work', true, true], ['/home/me', true, true], ['wsl://Ubuntu/home/me', true, false], ['ssh://box/home/me', false, false]] as const) {
    assert.equal(fileManagerOpens(place), files, place)
    assert.equal(editorOpens('zed', place), zed, place)
    assert.equal(editorOpens('vscode', place), true, place)
  }
})
