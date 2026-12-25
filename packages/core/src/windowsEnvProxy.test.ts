import assert from 'node:assert/strict'
import { test } from 'node:test'
import { POWERSHELL_ENV_PROXY, powershellEncoded } from './windowsEnvProxy.ts'

test('a script is encoded the way -EncodedCommand reads it', () => {
  assert.equal(Buffer.from(powershellEncoded('irm é'), 'base64').toString('utf16le'), 'irm é')
  assert.equal(Buffer.from(powershellEncoded(POWERSHELL_ENV_PROXY), 'base64').toString('utf16le'), POWERSHELL_ENV_PROXY)
})

test('the proxy script changes only this shell, and reads the proxy from the environment', () => {
  // No user-wide or machine-wide setting is written.
  assert.doesNotMatch(POWERSHELL_ENV_PROXY, /Set-ItemProperty|netsh|Registry|HKCU|HKLM|\[Environment\]::Set/i)
  // Changed only when the system's settings send the request direct.
  assert.match(POWERSHELL_ENV_PROXY, /GetProxy\(\$u\)\.AbsoluteUri -eq \$u/)
})

test('the shell is given no proxy address or password: it reads them from the environment there', () => {
  // The same arguments whatever the environment holds, so nothing of it is on the command line.
  assert.match(POWERSHELL_ENV_PROXY, /\$env:HTTPS_PROXY/)
  assert.doesNotMatch(POWERSHELL_ENV_PROXY, /[a-z]+:\/\/[^']*@|127\.0\.0\.1|:8080/)
})
