import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addressHasPassword, addressWithoutPassword, cloneAddress, cloneArgs, cloneFolderName, cloneProgress, hidePassword, parentFolder } from './index.ts'

test('https and ssh addresses are taken, with the folder name they give', () => {
  assert.deepEqual(cloneAddress('https://github.com/owner/app.git'), { ok: true, url: 'https://github.com/owner/app.git', name: 'app' })
  assert.deepEqual(cloneAddress('  https://github.com/owner/app  '), { ok: true, url: 'https://github.com/owner/app', name: 'app' })
  assert.deepEqual(cloneAddress('git@github.com:owner/app.git'), { ok: true, url: 'git@github.com:owner/app.git', name: 'app' })
  assert.deepEqual(cloneAddress('ssh://git@host.example:2222/team/tool.git'), { ok: true, url: 'ssh://git@host.example:2222/team/tool.git', name: 'tool' })
  assert.equal(cloneAddress('https://user:secret@example.com/o/r.git').ok, true)
})

test('an address that begins with a dash is refused, so git cannot read it as an option', () => {
  for (const a of ['--upload-pack=calc', '-oProxyCommand=calc', '-u', '--', ' --config=x']) assert.deepEqual(cloneAddress(a), { ok: false, reason: 'option' }, a)
  // A host or user that begins with a dash would be read as an option by ssh.
  for (const a of ['ssh://-oProxyCommand=calc/x/y', 'git@-oProxyCommand=calc:x/y', 'ssh://-user@host/x/y', 'https://-host/x/y']) assert.equal(cloneAddress(a).ok, false, a)
})

test('only https and ssh: other schemes, local paths and git helpers are refused', () => {
  for (const a of ['http://github.com/o/r.git', 'git://github.com/o/r.git', 'file:///etc', 'ext::sh -c calc', 'ext::calc', 'fd::3', '/home/me/app', 'C:\\work\\app', '../app', 'github.com/o/r', 'ftp://host/x/y']) {
    assert.equal(cloneAddress(a).ok, false, a)
  }
  assert.deepEqual(cloneAddress('http://github.com/o/r.git'), { ok: false, reason: 'scheme' })
  assert.deepEqual(cloneAddress(''), { ok: false, reason: 'empty' })
  assert.deepEqual(cloneAddress('   '), { ok: false, reason: 'empty' })
  assert.equal(cloneAddress(42).ok, false)
  assert.equal(cloneAddress(null).ok, false)
})

test('nothing that a shell or git would read as more than one word', () => {
  for (const a of ['https://github.com/o/r.git; calc', 'https://github.com/o/r.git && calc', 'https://github.com/o/r.git\ncalc', 'https://github.com/o/r.git\u0000', 'https://github.com/o/r.git --config=x', 'https://github.com/o/$(calc)', 'https://github.com/o/r.git|calc', 'https://github.com/o/`calc`']) {
    assert.equal(cloneAddress(a).ok, false, JSON.stringify(a))
  }
})

test('a path that goes up a folder, or gives no usable folder name, is refused', () => {
  for (const a of ['https://github.com/o/../r.git', 'https://github.com/o//r.git', 'https://github.com/o/..', 'https://github.com/o/.git', 'https://github.com/']) assert.equal(cloneAddress(a).ok, false, a)
  assert.equal(cloneFolderName('o/..'), null)
  assert.equal(cloneFolderName('o/a b'), null)
  assert.equal(cloneFolderName('owner/app.git'), 'app')
  assert.equal(cloneFolderName('owner/app/'), 'app')
  assert.equal(cloneFolderName('owner/app?x=1'), 'app')
  assert.equal(cloneAddress('https://example.com:99999/o/r.git').ok, false)
})

test('a password in an address is hidden from every text', () => {
  assert.equal(hidePassword('fatal: unable to access https://user:secret@example.com/o/r.git/: 401'), 'fatal: unable to access https://***@example.com/o/r.git/: 401')
  assert.equal(hidePassword("Cloning into 'r'... https://ghp_abc123@github.com/o/r.git"), "Cloning into 'r'... https://***@github.com/o/r.git")
  assert.equal(hidePassword('https://u:p@ss@example.com/o/r.git'), 'https://***@example.com/o/r.git')
  assert.equal(hidePassword('see https://a:b@x.io/p and https://c:d@y.io/q'), 'see https://***@x.io/p and https://***@y.io/q')
  assert.equal(hidePassword('https://github.com/o/r.git'), 'https://github.com/o/r.git')
  assert.equal(hidePassword('git@github.com:o/r.git'), 'git@github.com:o/r.git')
  assert.doesNotMatch(hidePassword('HTTPS://me:hunter2@example.com/x/y'), /hunter2/)
})

test('the address kept after cloning has no password', () => {
  assert.equal(addressHasPassword('https://user:secret@example.com/o/r.git'), true)
  assert.equal(addressHasPassword('https://ghp_token@github.com/o/r.git'), true)
  assert.equal(addressHasPassword('https://github.com/o/r.git'), false)
  assert.equal(addressHasPassword('git@github.com:o/r.git'), false)
  assert.equal(addressWithoutPassword('https://user:secret@example.com/o/r.git'), 'https://example.com/o/r.git')
  assert.equal(addressWithoutPassword('https://github.com/o/r.git'), 'https://github.com/o/r.git')
})

test('git is given the address and folder after --, with only https and ssh allowed', () => {
  const args = cloneArgs('https://github.com/o/r.git', '/work/r')
  assert.deepEqual(args.slice(-3), ['--', 'https://github.com/o/r.git', '/work/r'])
  assert.ok(args.indexOf('--') > args.indexOf('clone'))
  assert.deepEqual(args.slice(0, 6), ['-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'protocol.ssh.allow=always'])
  assert.ok(args.includes('--no-recurse-submodules'))
})

test('git\'s progress is read for its last step and percent', () => {
  assert.deepEqual(cloneProgress("Cloning into 'r'...\n"), { step: 'Cloning into', percent: null })
  assert.deepEqual(cloneProgress('Receiving objects:  45% (45/100)\rReceiving objects:  60% (60/100)\r'), { step: 'Receiving objects', percent: 60 })
  assert.deepEqual(cloneProgress('Resolving deltas: 100% (3/3), done.\n'), { step: 'Resolving deltas', percent: 100 })
  assert.equal(cloneProgress('fatal: nope'), null)
  assert.equal(cloneProgress(''), null)
})

test('a password in an ssh address is refused, an ordinary ssh user is not', () => {
  for (const a of ['ssh://git:secret@host.example/o/r.git', 'ssh://git:@host.example/o/r.git']) assert.equal(cloneAddress(a).ok, false, a)
  assert.equal(cloneAddress('ssh://git@host.example/o/r.git').ok, true)
  assert.equal(cloneAddress('git@host.example:o/r.git').ok, true)
})

test('the folder to suggest keeps a root as a root', () => {
  assert.equal(parentFolder('/home/me/app'), '/home/me')
  assert.equal(parentFolder('/home'), '/')
  assert.equal(parentFolder('/'), '/')
  assert.equal(parentFolder('C:\\work\\app'), 'C:\\work')
  assert.equal(parentFolder('C:\\work'), 'C:\\')
  assert.equal(parentFolder('C:\\work\\'), 'C:\\')
  assert.equal(parentFolder('C:\\'), 'C:\\')
  assert.equal(parentFolder('C:/work'), 'C:/')
  assert.equal(parentFolder(undefined), '')
})
