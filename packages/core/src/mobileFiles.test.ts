import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mobileFilesPath, parseMobilePathAsk, phoneImageType, phoneNameHidden, phonePathHidden } from './mobileFiles.ts'

test('secrets and keys are kept from a phone, examples are not', () => {
  for (const name of ['.env', '.ENV', '.env.local', '.env.production', 'server.pem', 'id_rsa', 'deploy.KEY', '.npmrc', '.ssh', '.git', 'credentials.json']) assert.equal(phoneNameHidden(name), true, name)
  for (const name of ['.env.example', '.env.local.sample', 'README.md', 'keys.ts', 'environment.ts', 'monkey', 'key']) assert.equal(phoneNameHidden(name), false, name)
})

test('a path through a hidden folder is hidden', () => {
  assert.equal(phonePathHidden('home/.ssh/config'), true)
  assert.equal(phonePathHidden('app\\.env'), true)
  assert.equal(phonePathHidden('src/app/main.ts'), false)
})

test('a phone asks only for a path inside the folder', () => {
  const ask = (path: string | null, needed: boolean) => parseMobilePathAsk(new URLSearchParams(path === null ? {} : { path }), needed)
  assert.equal(ask(null, false), '')
  assert.equal(ask(null, true), null, 'a file needs a path')
  assert.equal(ask('src/', false), 'src')
  assert.equal(ask('src/main.ts', true), 'src/main.ts')
  for (const bad of ['/etc/passwd', 'C:/Windows', '../x', 'a/../../x', 'a\0b', 'app/.env', '.ssh/id_rsa']) assert.equal(ask(bad, true), null, bad)
})

test('pictures are told by their names; SVG is text', () => {
  assert.equal(phoneImageType('a.PNG'), 'image/png')
  assert.equal(phoneImageType('photo.jpeg'), 'image/jpeg')
  assert.equal(phoneImageType('logo.svg'), null)
  assert.equal(phoneImageType('png'), null)
})

test('the request names the session and the path', () => {
  assert.equal(mobileFilesPath('s1', 'folder'), '/api/read-folder?session=s1')
  assert.equal(mobileFilesPath('s1', 'file', 'a b/c.ts'), '/api/read-file?session=s1&path=a+b%2Fc.ts')
})
