// The names in the user's settings for ssh (src/main/sshHosts.ts).

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { sshHostNames, sshHosts } = await import('./main/sshHosts.ts')

test('the names are taken, and no patterns, comments or other settings', () => {
  const text = [
    '# Host commented',
    'Host box',
    '  HostName 192.0.2.1',
    'host=dev  "build box"  # Host no',
    'HOST *.example.com !not one-?',
    'Host -oProxyCommand=x box',
    'Match host other',
    'HostKeyAlias alias',
    'Host "quoted" last',
  ].join('\r\n')
  assert.deepEqual(sshHostNames(text), ['box', 'dev', 'quoted', 'last'])
})

test('files that are included are read, and one that includes itself ends', () => {
  const home = mkdtempSync(join(tmpdir(), 'oyakata-ssh-'))
  try {
    assert.deepEqual(sshHosts(home), [])
    mkdirSync(join(home, '.ssh', 'more'), { recursive: true })
    writeFileSync(join(home, '.ssh', 'config'), 'Include more/*.conf ~/.ssh/one missing\nInclude config\nHost main\n')
    writeFileSync(join(home, '.ssh', 'one'), 'Host one\n')
    writeFileSync(join(home, '.ssh', 'more', 'b.conf'), 'Host b\n')
    writeFileSync(join(home, '.ssh', 'more', 'a.conf'), 'Host a\n')
    assert.deepEqual(new Set(sshHosts(home)), new Set(['a', 'b', 'one', 'main']))
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
