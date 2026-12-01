// End-to-end check of the `oyakata` command's launcher on Windows (launcher/oyakata.cs, built by
// `pnpm build`): what the command is given reaches the script as written, from each shell an agent
// may run it in, so that no part of a message is ever run as a command. The script here only prints
// what it was given; no app is started.
//
//   pnpm build && pnpm e2e launcher

import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installWindowsLauncher } from '../src/shared/windowsLauncher.ts'

if (process.platform !== 'win32') {
  console.log('PASS nothing to check: the launcher is for Windows')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// Japanese and a space in the folder's name, as in a Windows user's. No app is started, so this
// check waits for no turn when run alone.
const folder = mkdtempSync(join(tmpdir(), 'oyakata-e2e-起こし役 '))
copyFileSync(join(appDir, 'out', 'main', 'oyakata.exe'), join(folder, 'oyakata.exe'))
writeFileSync(
  join(folder, 'oyakata-cli.js'),
  `const args = process.argv.slice(2)
process.stdout.write(JSON.stringify({ args, node: process.env.ELECTRON_RUN_AS_NODE }) + '\\n')
process.exit(args[0] === 'fail' ? 3 : 0)
`,
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
// Node stands in for the app's executable.
const env = { ...process.env, [pathKey]: `${folder};${process.env[pathKey] ?? ''}`, OYAKATA_CLI_RUNTIME: process.execPath }
const run = (file, args, more = {}) => spawnSync(file, args, { env, encoding: 'utf8', windowsHide: true, timeout: 60_000, ...more })
/** What the script says it was given, from each line it printed. */
const given = (result) =>
  (result.stdout ?? '')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line))
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// Started by a program, with no shell between: everything, an empty argument too.
const all = ['say "hi" now', 'A&ver', '%OS%', 'a>b', 'x|y', 'line one\nline two', '', 'ends with\\', '--', '--help', '日本語']
const direct = run(join(folder, 'oyakata.exe'), all)
check('a program’s arguments arrive as given, and the script runs as Node', same(given(direct)[0], { args: all, node: '1' }), direct.stdout || direct.stderr)
const refused = run(join(folder, 'oyakata.exe'), ['fail'])
check('the command ends as the script does', refused.status === 3, String(refused.status))
const outside = run(join(folder, 'oyakata.exe'), [], { env: { ...env, OYAKATA_CLI_RUNTIME: '' } })
check('outside a session it says where to run it', outside.status === 1 && /run this inside a session started by Oyakata/.test(outside.stderr), outside.stderr)

// PowerShell: each argument in single quotes (taken as written), one with a line break, then the
// same through a variable, as a script passing on text from elsewhere would.
const script = join(folder, 'run.ps1')
const words = ['A&ver', '%OS%', 'a>b', 'x|y', '--', '日本語']
writeFileSync(
  script,
  // The mark at its start has Windows PowerShell read the file as UTF-8.
  `﻿oyakata ${words.map((w) => `'${w}'`).join(' ')} "line one\`nline two"
$text = "first & ver\`nsecond %OS%"
oyakata $text
oyakata fail | Out-Null
"exit=$LASTEXITCODE"
oyakata 'say "hi" now'
`,
)
for (const shell of ['powershell', 'pwsh']) {
  const result = run(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script])
  if (result.error?.code === 'ENOENT') {
    console.log(`PASS ${shell} is not on this computer`)
    continue
  }
  // One line from each call, but the failing one's, whose output the script takes.
  const [first, second, quoted] = given(result)
  check(`${shell}: symbols and a line break arrive as written`, same(first?.args, [...words, 'line one\nline two']), result.stdout || result.stderr)
  check(`${shell}: text from a variable stays one argument, nothing in it run`, same(second?.args, ['first & ver\nsecond %OS%']) && !/Microsoft Windows \[/.test(result.stdout), result.stdout)
  check(`${shell}: the exit code comes back`, /exit=3/.test(result.stdout), result.stdout)
  // Windows PowerShell drops double quotes inside an argument it hands any program.
  if (shell === 'pwsh') check('pwsh: double quotes inside an argument are kept', same(quoted?.args, ['say "hi" now']), result.stdout)
}

// Where the program could not be put: no batch file stands in, and PowerShell is told why, with
// nothing of what it was given run.
const bare = join(folder, 'bare')
mkdirSync(bare)
// The POSIX script of the same name is there too, as in the app's folder.
writeFileSync(join(bare, 'oyakata'), '#!/bin/sh\n')
writeFileSync(join(bare, 'oyakata.cmd'), '@echo off\r\n')
installWindowsLauncher(bare, join(bare, 'not-built.exe'))
const without = join(folder, 'without.ps1')
writeFileSync(without, `oyakata 'A&ver' "first & ver\`nsecond"\n"exit=$LASTEXITCODE"\n`)
const bareEnv = { ...env, [pathKey]: `${bare};${process.env[pathKey] ?? ''}` }
for (const shell of ['powershell', 'pwsh']) {
  const result = run(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', without], { env: bareEnv })
  if (result.error?.code === 'ENOENT') continue
  check(
    `${shell}: without the program, it says why, fails, and runs nothing of what it was given`,
    /could not write its oyakata\.exe/.test(result.stderr) && /exit=1/.test(result.stdout) && !/Microsoft Windows \[/.test(result.stdout) && !existsSync(join(bare, 'oyakata.cmd')),
    result.stdout + result.stderr,
  )
}

// cmd: inside quotes, what it would otherwise take as its own stays text.
const cmd = run('cmd.exe', ['/d', '/s', '/c', '"oyakata "A&ver" "a>b" "x|y" -- plain"'], { windowsVerbatimArguments: true })
check('cmd: quoted symbols arrive as written, found as `oyakata` on the PATH', same(given(cmd)[0]?.args, ['A&ver', 'a>b', 'x|y', '--', 'plain']), cmd.stdout || cmd.stderr)

rmSync(folder, { recursive: true, force: true })
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
