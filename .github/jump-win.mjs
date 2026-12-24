// Does a jump host's ssh ask on Windows, started hidden as the app starts it? And does it stay behind?
import { spawn, execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
const W = join(homedir(), 'jumptry').replaceAll('\\', '/')
mkdirSync(W, { recursive: true })
const ssh = 'C:\\Windows\\System32\\OpenSSH\\ssh.exe'
execFileSync('C:\\Windows\\System32\\OpenSSH\\ssh-keygen.exe', ['-q', '-t', 'ed25519', '-N', 'secret', '-f', `${W}/locked`])
appendFileSync('C:/ProgramData/ssh/check_keys', readFileSync(`${W}/locked.pub`, 'utf8'))
const open = `${homedir().replaceAll('\\', '/')}/.ssh/id_check`, known = `${homedir().replaceAll('\\', '/')}/.ssh/known_hosts`
writeFileSync(`${W}/none`, '')
writeFileSync(`${W}/ask.cmd`, `@echo off\r\necho ASKED %* >> "${W.replaceAll('/', '\\')}\\asked"\r\nexit /b 1\r\n`)
const conf = (jumpKey, targetKey, jumpKnown) => writeFileSync(`${W}/conf`, [['jump', jumpKey, jumpKnown], ['target', targetKey, known]].map(([n, k, h]) => `Host ${n}\n  HostName 127.0.0.1\n  User "${userInfo().username}"\n  IdentityFile "${k}"\n  IdentitiesOnly yes\n  UserKnownHostsFile "${h}"\n  GlobalKnownHostsFile "${W}/none"\n${n === 'target' ? '  ProxyJump jump\n' : ''}`).join(''))
const ours = () => execFileSync('powershell', ['-NoProfile', '-Command', "(Get-CimInstance Win32_Process -Filter \"Name='ssh.exe'\" | Measure-Object).Count"], { encoding: 'utf8' }).trim()
async function attempt(name, extra) {
  rmSync(`${W}/asked`, { force: true })
  const from = Date.now()
  const child = spawn(ssh, ['-F', `${W}/conf`, '-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', 'target', 'echo REACHED'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...extra } })
  let out = ''
  child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (out += d))
  const code = await Promise.race([new Promise((r) => child.once('close', r)), new Promise((r) => setTimeout(() => r('STILL WAITING'), 30_000))])
  const took = Date.now() - from
  if (code === 'STILL WAITING') child.kill()
  await new Promise((r) => setTimeout(r, 2000))
  console.log(`TRY ${name} ${JSON.stringify(extra)} | ${code} | ${(took / 1000).toFixed(1)}s | asked: ${existsSync(`${W}/asked`) ? readFileSync(`${W}/asked`, 'utf8').trim().slice(0, 120) : ''} | ssh left after: ${ours()} | ${out.trim().split(/\r?\n/).slice(-2).join(' ')}`)
}
const asker = { SSH_ASKPASS: `${W}/ask.cmd`, DISPLAY: ':0' }
for (const extra of [{}, asker, { SSH_ASKPASS_REQUIRE: 'never' }, { ...asker, SSH_ASKPASS_REQUIRE: 'never' }]) {
  conf(open, open, known); await attempt('all fine', extra)
  conf(`${W}/locked`, open, known); await attempt('jump key has a passphrase', extra)
  conf(open, open, `${W}/none`); await attempt('jump not known', extra)
}
process.exit(0)
