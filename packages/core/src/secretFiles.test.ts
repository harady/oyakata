import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mayHoldSecrets } from './secretFiles.ts'

test('a file that may hold passwords or keys is told by its name', () => {
  for (const path of ['/home/me/.ssh/config', 'C:\\Users\\me\\app\\.env', '/home/me/.claude/.credentials.json', 'C:\\Users\\me\\.codex\\Auth.json', '/home/me/.config/gh/hosts.yml', '/home/me/.docker/config.json', '/home/me/.password-store/mail.txt', '/srv/server.pem']) {
    assert.equal(mayHoldSecrets(path), true, path)
  }
  for (const path of ['/home/me/.claude/plans/a.md', 'C:\\logs\\build.log', '/etc/hosts', '/home/me/app/config.json', '/home/me/ansible/hosts.yml', '/home/me/.env.example', '']) {
    assert.equal(mayHoldSecrets(path), false, path)
  }
})
