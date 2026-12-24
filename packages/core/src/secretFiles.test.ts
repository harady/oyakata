import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mayHoldSecrets } from './secretFiles.ts'

test('a file that may hold passwords or keys is told by its name', () => {
  for (const path of ['/home/me/.ssh/config', 'C:\\Users\\me\\app\\.env', '/home/me/.claude/.credentials.json', 'C:\\Users\\me\\.codex\\Auth.json', '/home/me/.config/gh/hosts.yml', '/home/me/.docker/config.json', '/home/me/.password-store/mail.txt', '/srv/server.pem', '/home/me/.zsh_history', 'C:\\Users\\me\\AppData\\Roaming\\Microsoft\\Windows\\PowerShell\\PSReadLine\\ConsoleHost_history.txt', '/home/me/.terraform.d/credentials.tfrc.json', '/home/me/.m2/settings.xml', '/home/me/.gradle/gradle.properties', '/home/me/.config/hub', '/home/me/.local/share/keyrings/login.keyring', '/home/me/.bash_history', '/srv/infra/terraform.tfstate', '/srv/infra/terraform.tfstate.backup', '/srv/infra/prod.auto.tfvars', '/home/me/work.ovpn', '/home/me/.boto', '/home/me/.s3cfg', '/home/me/.config/gcloud/application_default_credentials.json']) {
    assert.equal(mayHoldSecrets(path), true, path)
  }
  for (const path of ['/home/me/.claude/plans/a.md', 'C:\\logs\\build.log', '/etc/hosts', '/home/me/app/config.json', '/home/me/ansible/hosts.yml', '/home/me/.env.example', '/srv/infra/main.tf', '/home/me/app/gradle.properties', '/home/me/app/settings.xml', '/home/me/history.md', '']) {
    assert.equal(mayHoldSecrets(path), false, path)
  }
})
