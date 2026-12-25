import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { POWERSHELL_ENV_PROXY, powershellEncoded } from './windowsEnvProxy.ts'

test('a script is encoded the way -EncodedCommand reads it', () => {
  assert.equal(Buffer.from(powershellEncoded('irm é'), 'base64').toString('utf16le'), 'irm é')
  assert.equal(Buffer.from(powershellEncoded(POWERSHELL_ENV_PROXY), 'base64').toString('utf16le'), POWERSHELL_ENV_PROXY)
})

test('the proxy script changes only this shell, and reads the proxy from the environment', () => {
  // No user-wide or machine-wide setting is written.
  assert.doesNotMatch(POWERSHELL_ENV_PROXY, /Set-ItemProperty|netsh|Registry|HKCU|HKLM|\[Environment\]::Set/i)
  // Left as it is when the system's settings already send the request through a proxy.
  assert.match(POWERSHELL_ENV_PROXY, /GetProxy\(\$u\)\.AbsoluteUri -ne \$u\) \{ return \}/)
})

test('the shell is given no proxy address or password: it reads them from the environment there', () => {
  // The same arguments whatever the environment holds, so nothing of it is on the command line.
  assert.match(POWERSHELL_ENV_PROXY, /\$env:HTTPS_PROXY/)
  assert.doesNotMatch(POWERSHELL_ENV_PROXY, /[a-z]+:\/\/[^']*@|127\.0\.0\.1|:8080/)
})

/** Runs the script in Windows PowerShell, then asks where requests would go: lines of its answers, and what it printed as errors. */
function runIn(env: Record<string, string>): { lines: string[]; errors: string } {
  const probe = [
    "$ProgressPreference = 'SilentlyContinue'",
    POWERSHELL_ENV_PROXY,
    "$q = [System.Net.WebRequest]::DefaultWebProxy",
    "$q.GetProxy('https://claude.ai/').AbsoluteUri",
    "$q.GetProxy('https://api.example.org:8443/x').AbsoluteUri",
    "if ($q.Credentials) { 'user ' + $q.Credentials.UserName } else { 'no user' }",
    "if (Get-Variable p -ErrorAction SilentlyContinue) { 'kept' } else { 'none kept' }",
  ].join('\n')
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(https?|all|no)_proxy$/i.test(k))) as Record<string, string>
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', powershellEncoded(probe)], { env: { ...clean, ...env }, encoding: 'utf8', windowsHide: true, timeout: 60_000 })
  // Errors come as CLIXML records with S="Error" (progress records, which are not, are let be), or as plain text.
  const errors = [...run.stderr.matchAll(/<S S="Error">([^<]*)<\/S>/g)].map((m) => m[1]).join('') + run.stderr.replace(/#< CLIXML|<Objs[\s\S]*?<\/Objs>/g, '').trim()
  return { lines: run.stdout.trim().split(/\r?\n/), errors }
}

const onWindows = { skip: process.platform !== 'win32' && 'Windows PowerShell is on Windows only' }

test('in Windows PowerShell, the shell follows an http proxy, with its user and NO_PROXY', onWindows, () => {
  const { lines, errors } = runIn({ HTTPS_PROXY: 'http://us%40er:p%3Ass@127.0.0.1:9', NO_PROXY: 'localhost, .example.org' })
  assert.deepEqual(lines, ['http://127.0.0.1:9/', 'https://api.example.org:8443/x', 'user us@er', 'none kept'])
  assert.equal(errors, '')
})

test('in Windows PowerShell, no proxy, another kind of proxy or one that cannot be read leaves the shell as it is, quietly', onWindows, () => {
  for (const HTTPS_PROXY of ['', 'socks5://127.0.0.1:1080', 'https://127.0.0.1:9', 'http://user:pass#word@127.0.0.1:9']) {
    const { lines, errors } = runIn(HTTPS_PROXY ? { HTTPS_PROXY } : {})
    assert.deepEqual(lines, ['https://claude.ai/', 'https://api.example.org:8443/x', 'no user', 'none kept'], HTTPS_PROXY)
    assert.equal(errors, '', HTTPS_PROXY)
    assert.ok(!lines.join(' ').includes('word'), 'the password is not shown')
  }
})
