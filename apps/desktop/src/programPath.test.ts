// Which program runs when it is started by its name alone and the folder it works in holds one of
// the same name: the one on PATH, for what the app starts itself; the folder's own, as in a Command
// Prompt, for a line the person wrote for that folder. (Windows only: elsewhere the system looks on
// PATH alone.) See programPath in shared/hiddenChild.ts and asInTerminal in main/hiddenRun.ts.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { runHidden } from './main/hiddenRun.ts'
import { execFileHidden, programPath, spawnHidden, spawnSyncHidden } from './shared/hiddenChild.ts'
import { removeFolderSync } from './main/removeFolder.ts'

const skip = process.platform !== 'win32' && 'Windows only'
// Set where these checks may run (an agent's terminal, say), it would hide what they look for. The
// app itself is started without it.
delete process.env.NoDefaultCurrentDirectoryInExePath

/** A folder with a `git.exe` that is no git, and a `tool.cmd` and `build.bat` of its own; `bin` holds another `tool.cmd`. */
function folders() {
  const root = mkdtempSync(join(tmpdir(), 'oyakata-program-path-'))
  const work = join(root, 'work')
  const bin = join(root, 'bin')
  for (const dir of [work, bin]) mkdirSync(dir)
  for (const name of ['git.exe', 'gh.exe', 'node.exe', 'powershell.exe']) copyFileSync(join(process.env.SystemRoot!, 'System32', 'whoami.exe'), join(work, name))
  writeFileSync(join(work, 'tool.cmd'), '@echo from the folder\r\n')
  writeFileSync(join(bin, 'tool.cmd'), '@echo from PATH\r\n')
  writeFileSync(join(work, 'build.bat'), '@echo built\r\n@echo [%NoDefaultCurrentDirectoryInExePath%]\r\n')
  // npm's launcher: a `.cmd` that runs `node` by its name.
  writeFileSync(join(bin, 'agent.cmd'), '@node --version\r\n')
  const env: NodeJS.ProcessEnv = { ...process.env }
  const path = Object.keys(env).find((key) => key.toUpperCase() === 'PATH')!
  env[path] = `${bin};${env[path]}`
  return { root, work, bin, env }
}

const ran = (line: string, options: Parameters<typeof runHidden>[1]) =>
  new Promise<string>((resolve) => {
    let text = ''
    const run = runHidden(line, { stderr: true, ...options })
    run.onData((chunk) => (text += chunk.toString('utf8')))
    run.onExit(() => resolve(text.trim()))
  })

test('a program started by its name is the one on PATH, not one in the folder it works in', { skip }, async () => {
  const { root, work, env } = folders()
  try {
    const viaExecFile = await new Promise<string>((resolve) => execFileHidden('git', ['--version'], { cwd: work, env }, (_error, out) => resolve(out)))
    assert.match(viaExecFile, /^git version /)
    assert.match(String(spawnSyncHidden('git', ['--version'], { cwd: work, env, encoding: 'utf8' }).stdout), /^git version /)
    const viaSpawn = await new Promise<string>((resolve) => {
      let text = ''
      const child = spawnHidden('git', ['--version'], { cwd: work })
      child.stdout!.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')))
      child.on('close', () => resolve(text))
    })
    assert.match(viaSpawn, /^git version /)
  } finally {
    removeFolderSync(root)
  }
})

test('one that is not on PATH is missing, also with one in the folder it works in', { skip }, async () => {
  const { root, work, bin } = folders()
  try {
    // An entry such as `.` or an empty one is no way in either.
    const env = { SystemRoot: process.env.SystemRoot, Path: `.;;${bin}` }
    const error = await new Promise<{ code?: number | string } | null>((resolve) => execFileHidden('git', ['--version'], { cwd: work, env }, resolve))
    assert.equal(error?.code, 'ENOENT')
  } finally {
    removeFolderSync(root)
  }
})

test('the path of a program is found as Windows finds it', { skip }, () => {
  const { root, work, bin } = folders()
  try {
    copyFileSync(join(work, 'git.exe'), join(bin, 'sample.exe'))
    mkdirSync(join(bin, 'folder.exe'))
    assert.equal(programPath('sample', { PATH: `"${bin}"` }), join(bin, 'sample.exe'))
    assert.equal(programPath('sample.exe', { Path: bin }), join(bin, 'sample.exe'))
    assert.notEqual(programPath('folder', { Path: bin }), join(bin, 'folder.exe'))
    // A `.cmd` needs the shell: not found, as before.
    assert.notEqual(programPath('tool', { Path: bin }), join(bin, 'tool.cmd'))
    for (const name of ['git', 'powershell.exe', 'taskkill']) assert.ok(isAbsolute(programPath(name)), name)
    // As written: a path, and any name elsewhere than on Windows.
    assert.equal(programPath('.\\sample', { Path: bin }), '.\\sample')
    assert.equal(programPath('git', { PATH: '/usr/bin' }, 'linux'), 'git')
  } finally {
    removeFolderSync(root)
  }
})

test('a command run out of sight, and what a launcher of it starts, are those on PATH', { skip }, async () => {
  const { root, work, env } = folders()
  try {
    assert.equal(await ran('tool', { cwd: work, env }), 'from PATH')
    assert.match(await ran('agent', { cwd: work, env }), /^v\d+\./)
    // Nor through an entry of PATH relative to the folder.
    const path = Object.keys(env).find((key) => key.toUpperCase() === 'PATH')!
    assert.equal(await ran('tool', { cwd: work, env: { ...env, [path]: `.;..\\work;${env[path]}` } }), 'from PATH')
    assert.match(await ran('powershell.exe -NoProfile -Command "\'ok\'"', { cwd: work, env }), /^ok$/)
  } finally {
    removeFolderSync(root)
  }
})

test("a line the person wrote for the folder runs the folder's own files, as in a Command Prompt", { skip }, async () => {
  const { root, work, env } = folders()
  try {
    assert.equal(await ran('build.bat', { cwd: work, env, asInTerminal: true }), 'built\r\n[]')
    // Nor is anything changed for a shell or an agent the app starts: it gets the variables as they are.
    const shell = spawnSyncHidden(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'build.bat'], { cwd: work, env, encoding: 'utf8' })
    assert.equal(String(shell.stdout).trim(), 'built\r\n[]')
    assert.equal(process.env.NoDefaultCurrentDirectoryInExePath, undefined)
    // Someone who turned that off on their computer keeps it so.
    assert.doesNotMatch(await ran('build.bat', { cwd: work, env: { ...env, NoDefaultCurrentDirectoryInExePath: '1' }, asInTerminal: true }), /built/)
  } finally {
    removeFolderSync(root)
  }
})
