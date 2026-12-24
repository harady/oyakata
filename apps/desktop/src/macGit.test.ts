import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gitOnlyOffersTools } from './main/macGit.ts'

const PATH = '/opt/homebrew/bin:/usr/bin:/bin'
const here = (...paths: string[]) => (path: string) => paths.includes(path)

test('the git of a Mac with no developer tools is left alone', () => {
  assert.equal(gitOnlyOffersTools('darwin', { PATH }, here('/usr/bin/git')), true)
  assert.equal(gitOnlyOffersTools('darwin', { PATH: '/usr/bin/:/bin' }, here('/usr/bin/git')), true)
})

test('a git that works is used', () => {
  for (const tools of ['/Library/Developer/CommandLineTools/usr/bin/git', '/Applications/Xcode.app/Contents/Developer', '/var/db/xcode_select_link']) {
    assert.equal(gitOnlyOffersTools('darwin', { PATH }, here('/usr/bin/git', tools)), false, tools)
  }
  assert.equal(gitOnlyOffersTools('darwin', { PATH }, here('/usr/bin/git', '/opt/homebrew/bin/git')), false)
  assert.equal(gitOnlyOffersTools('darwin', { PATH, DEVELOPER_DIR: '/Volumes/Tools' }, here('/usr/bin/git')), false)
  assert.equal(gitOnlyOffersTools('linux', { PATH }, here('/usr/bin/git')), false)
})

test('no git at all is for the usual lookup to say', () => {
  assert.equal(gitOnlyOffersTools('darwin', { PATH }, here()), false)
  assert.equal(gitOnlyOffersTools('darwin', {}, here('/usr/bin/git')), false)
})
