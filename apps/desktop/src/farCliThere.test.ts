// The `oyakata` command in a session on another machine: its files, its variables, and that it runs
// there as it is typed, in a login shell on Linux and in PowerShell on Windows.

import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, realpathSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { CLI_BIN_VAR, CLI_RUNTIME_VAR, CLI_SCRIPT_NAME, CLI_SESSION_VAR, CLI_URL_VAR } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { farCliEnv, farCliFiles, machineTerminal, machineWindowsTerminal, withFarCliCommand, withFarCliPath } = await import('./main/machineSessions.ts')

test('the command there is a launcher and its script, with no path nor token in them', () => {
  const files = farCliFiles()
  assert.deepEqual(Object.keys(files).sort(), ['oyakata', CLI_SCRIPT_NAME].sort())
  assert.equal(files.oyakata!.run, true)
  for (const file of Object.values(files)) assert.doesNotMatch(file.text, /\/cli\/[0-9a-f]{16}|[A-Za-z]:\\Users|\/home\//)
})

test('it runs by the host’s own Node there, its address and token only in a variable', () => {
  const url = 'http://127.0.0.1:4000/cli/abc?session=s_a'
  const linux = farCliEnv({ sessionId: 's_a', url, folder: '/home/me/.oyakata/data/x/sessions/s_a', helper: ['/home/me/.oyakata/host/node-1/node', '/home/me/.oyakata/host/c/far.js'], windows: false })
  assert.deepEqual(linux, { [CLI_SESSION_VAR]: 's_a', [CLI_URL_VAR]: url, [CLI_RUNTIME_VAR]: '/home/me/.oyakata/host/node-1/node', [CLI_BIN_VAR]: '/home/me/.oyakata/data/x/sessions/s_a' })
  const windows = farCliEnv({ sessionId: 's_a', url, folder: 'C:/Users/me/.oyakata/data/x/sessions/s_a', helper: ['.oyakata\\host\\node-1\\node.exe', 'far.js'], windows: true, home: 'C:\\Users\\me' })
  assert.equal(windows?.[CLI_RUNTIME_VAR], 'C:\\Users\\me\\.oyakata\\host\\node-1\\node.exe')
  assert.equal(windows?.[CLI_BIN_VAR], 'C:\\Users\\me\\.oyakata\\data\\x\\sessions\\s_a')
  // Without its home there, the paths of the helper cannot be had: no command, rather than a wrong one.
  assert.equal(farCliEnv({ sessionId: 's_a', url, folder: 'C:/x', helper: ['n.exe'], windows: true }), null)
})

test('its folder goes first on PATH, by the key as that machine spells it', () => {
  assert.equal(withFarCliPath({ Path: 'C:\\a;C:\\b' }, 'C:\\bin').Path, 'C:\\bin;C:\\a;C:\\b')
  assert.equal(withFarCliPath({ PATH: '/usr/bin:/bin' }, '/x', ':').PATH, '/x:/usr/bin:/bin')
  assert.equal(withFarCliPath({ PATH: '/x:/usr/bin' }, '/x', ':').PATH, '/x:/usr/bin')
  assert.equal(withFarCliPath({}, '/x', ':').PATH, '/x')
  assert.equal(withFarCliCommand(''), '')
  assert.ok(withFarCliCommand('claude').endsWith('; claude'))
})

/** A stand-in for the host's endpoint: answers each request with what it was asked. */
async function endpoint(): Promise<{ url: string; asked: unknown[]; close: () => void }> {
  const asked: unknown[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d)).on('end', () => {
      const got = JSON.parse(body) as { args: string[] }
      asked.push(got)
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ ok: true, message: `heard: ${got.args.join('|')}` }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  return { url: `http://127.0.0.1:${port}/cli/abc?session=s_a`, asked, close: () => server.close() }
}

function run(file: string, args: string[], env: Record<string, string>): Promise<{ out: string; code: number | null }> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    child.on('close', (code) => resolve({ out, code }))
  })
}

function folderWithCommand(): string {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-far-cli-')))
  for (const [name, file] of Object.entries(farCliFiles())) {
    writeFileSync(join(folder, name), file.text)
    if (file.run && process.platform !== 'win32') chmodSync(join(folder, name), 0o755)
  }
  return folder
}

test('in PowerShell there, `oyakata` runs the command, in its terminal and after its agent', { skip: process.platform !== 'win32', timeout: 60_000 }, async () => {
  const far = await endpoint()
  try {
    const folder = folderWithCommand()
    const cli = farCliEnv({ sessionId: 's_a', url: far.url, folder, helper: ['node.exe'], windows: true, home: process.execPath.replace(/\\node\.exe$/i, '') })!
    const env = withFarCliPath({ ...(process.env as Record<string, string>), OYAKATA_CLI_PORT_FILE: '', ...cli }, cli[CLI_BIN_VAR]!)
    for (const command of ['', "Write-Output 'agent'"]) {
      const spawned = machineWindowsTerminal(folder.replace(/\\/g, '/'), command, { cols: 80, rows: 24 }, '1', env)
      // The shell left (-NoExit) is given its command on stdin's end: run it as a script once instead.
      const script = Buffer.from(spawned.args.at(-1)!, 'base64').toString('utf16le') + "\noyakata session list 'two words'\nexit $LASTEXITCODE"
      const said = await run(spawned.file, ['-NoProfile', '-ExecutionPolicy', 'Restricted', '-NoLogo', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], spawned.env)
      assert.match(said.out, /heard: session\|list\|two words/, said.out)
      assert.equal(said.code, 0)
    }
  } finally {
    far.close()
  }
})

test('in the login shell on Linux and macOS, `oyakata` is on PATH for what the terminal runs, after the profile is read', { skip: process.platform === 'win32', timeout: 60_000 }, async () => {
  const far = await endpoint()
  try {
    const folder = folderWithCommand()
    const cli = farCliEnv({ sessionId: 's_a', url: far.url, folder, helper: [process.execPath], windows: false })!
    const plain = machineTerminal(folder, withFarCliCommand("oyakata session list 'two words'"), { cols: 80, rows: 24 }, '1')
    const heard = await run('/bin/sh', [...plain.args], { ...plain.env, ...cli })
    assert.match(heard.out, /heard: session\|list\|two words/, heard.out)
  } finally {
    far.close()
  }
})
