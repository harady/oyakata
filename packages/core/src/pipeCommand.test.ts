import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cmdShimTarget, codexGuideConfig, commandWords, powershellLine, powershellWords, quoteShellArg, windowsTerminalLine } from './index.ts'

test('splits a command into its words, as a shell does', () => {
  assert.deepEqual(commandWords('claude'), ['claude'])
  assert.deepEqual(commandWords('  claude   --verbose '), ['claude', '--verbose'])
  assert.deepEqual(commandWords('"C:\\Program Files\\Claude\\claude.exe" --x'), ['C:\\Program Files\\Claude\\claude.exe', '--x'])
  assert.deepEqual(commandWords("'/opt/my tools/claude' ''"), ['/opt/my tools/claude', ''])
  assert.deepEqual(commandWords(''), [])
})

// As npm writes it for a package's command (cmd-shim).
const NODE_SHIM = `@ECHO off
GOTO start
:find_dp0
SET dp0=%~dp0
EXIT /b
:start
SETLOCAL
CALL :find_dp0

IF EXIST "%dp0%\\node.exe" (
  SET "_prog=%dp0%\\node.exe"
) ELSE (
  SET "_prog=node"
  SET PATHEXT=%PATHEXT:;.JS;=;%
)

endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*
`
const EXE_SHIM = `@ECHO off
GOTO start
:find_dp0
SET dp0=%~dp0
EXIT /b
:start
SETLOCAL
CALL :find_dp0
"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*
`

test('reads what an npm command file runs', () => {
  assert.deepEqual(cmdShimTarget(NODE_SHIM), { script: 'node_modules\\@anthropic-ai\\claude-code\\cli.js' })
  assert.deepEqual(cmdShimTarget(EXE_SHIM), { program: 'node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe' })
})

// As pnpm writes it, and npm did before it named its folder in a variable: the script on two lines.
const PNPM_SHIM = `@SETLOCAL
@IF NOT DEFINED NODE_PATH (
  @SET "NODE_PATH=C:\\pnpm\\global\\5\\.pnpm\\node_modules"
) ELSE (
  @SET "NODE_PATH=C:\\pnpm\\global\\5\\.pnpm\\node_modules;%NODE_PATH%"
)
@IF EXIST "%~dp0\\node.exe" (
  "%~dp0\\node.exe"  "%~dp0\\global\\5\\node_modules\\@openai\\codex\\bin\\codex.js" %*
) ELSE (
  @SET PATHEXT=%PATHEXT:;.JS;=;%
  node  "%~dp0\\global\\5\\node_modules\\@openai\\codex\\bin\\codex.js" %*
)
`
const OLD_NPM_SHIM = `@IF EXIST "%~dp0\\node.exe" (
  "%~dp0\\node.exe"  "%~dp0\\node_modules\\agent\\cli.js" %*
) ELSE (
  @SETLOCAL
  @SET PATHEXT=%PATHEXT:;.JS;=;%
  node  "%~dp0\\node_modules\\agent\\cli.js" %*
)`

test('reads what pnpm’s and an older npm’s do, and Node’s options in one', () => {
  assert.deepEqual(cmdShimTarget(PNPM_SHIM), { script: 'global\\5\\node_modules\\@openai\\codex\\bin\\codex.js' })
  assert.deepEqual(cmdShimTarget(OLD_NPM_SHIM), { script: 'node_modules\\agent\\cli.js' })
  assert.deepEqual(cmdShimTarget('@"%_prog%" --no-warnings --max-old-space-size=4096 "%dp0%\\cli.js" %*'), { script: 'cli.js', options: ['--no-warnings', '--max-old-space-size=4096'] })
})

test('one written by hand is read only when starting its target is all it does', () => {
  assert.deepEqual(cmdShimTarget('@echo off\r\nrem was "%~dp0\\old\\cli.js" %*\r\n:: and this\r\n"%~dp0\\new\\claude.exe" %*\r\n'), { program: 'new\\claude.exe' })
  assert.deepEqual(cmdShimTarget('@"%~dp0claude.exe" %*'), { program: 'claude.exe' })
  const start = '"%_prog%"  "%dp0%\\cli.js" %*'
  for (const more of [
    // It runs something first, or goes on with something else;
    'node "%~dp0\\setup.js"', 'call "C:\\tools\\claude.exe" %*',
    // sets what its agent reads;
    'set CLAUDE_CONFIG_DIR=D:\\work', 'set "CODEX_HOME=%~dp0\\home"', 'cd /d D:\\work',
    // may start another, or may not start at all.
    '"%_prog%"  "%dp0%\\other.js" %*', 'if "%1"=="" goto :eof',
  ]) {
    assert.equal(cmdShimTarget(`@echo off\r\n${more}\r\n${start}\r\n`), null, more)
    assert.equal(cmdShimTarget(`@echo off\r\n${start}\r\n${more}\r\n`), null, more)
  }
  // Given arguments of its own, or named elsewhere than beside it.
  for (const one of ['"%~dp0\\claude.exe" --model opus %*', '"%~dp0\\claude.exe"', '@echo off\r\nclaude.exe %*\r\n', '"%dp0%\\..\\other\\cli.js" %*', '"%dp0%\\cli.js" %*', '', '@echo off']) assert.equal(cmdShimTarget(one), null, one)
})

test('a command line read as PowerShell passes it to a program, for the plain part of its language', () => {
  assert.deepEqual(powershellWords('claude'), ['claude'])
  assert.deepEqual(powershellWords('  codex   --model gpt-5  '), ['codex', '--model', 'gpt-5'])
  // As the app writes its arguments (quoteShellArg): single quotes, two for one inside.
  assert.deepEqual(powershellWords("claude --settings 'C:\\Users\\a b\\s.json' --plugin-dir 'C:\\x'"), ['claude', '--settings', 'C:\\Users\\a b\\s.json', '--plugin-dir', 'C:\\x'])
  assert.deepEqual(powershellWords("codex -c 'hooks.Stop=[{hooks=[{type=''command'',command=''C:\\h.cmd'',timeout=30}]}]'"), [
    'codex',
    '-c',
    "hooks.Stop=[{hooks=[{type='command',command='C:\\h.cmd',timeout=30}]}]",
  ])
  // The pointer to the guide a Codex session is given: its commas, colons and brackets are quoted.
  assert.deepEqual(powershellWords(`codex -c ${quoteShellArg(codexGuideConfig(), 'win32')}`), ['codex', '-c', codexGuideConfig()])
  assert.deepEqual(powershellWords('node "C:\\agent dir\\run.mjs" --x=1'), ['node', 'C:\\agent dir\\run.mjs', '--x=1'])
  assert.deepEqual(powershellWords("node 'C:\\stand-in.mjs' codex"), ['node', 'C:\\stand-in.mjs', 'codex'])
  assert.deepEqual(powershellWords("claude --name 'It''s'"), ['claude', '--name', "It's"])
  assert.deepEqual(powershellWords('C:\\tools\\agent.exe --fast'), ['C:\\tools\\agent.exe', '--fast'])
  // A folder named with typographic quotes, as the app writes it, is read back whole.
  for (const quote of ['\u2018', '\u2019', '\u201a', '\u201b']) {
    const file = `C:\\Users\\O${quote}Brien\\s.json`
    assert.deepEqual(powershellWords(`claude --settings ${quoteShellArg(file, 'win32')}`), ['claude', '--settings', file])
  }
  // Left to PowerShell: anything it would read as more than words.
  for (const line of [
    '$env:X=1; claude',
    'claude --key $env:KEY',
    'claude | tee log.txt',
    'claude > out.txt',
    'claude; codex',
    'claude && codex',
    '& "C:\\tools\\agent.exe"',
    "'C:\\tools\\agent.exe' --fast",
    'claude @args',
    'claude (Get-Item .)',
    'claude {x}',
    'claude a,b',
    'claude # a comment',
    'claude "a `n b"',
    'claude "$HOME"',
    'claude --% raw',
    'claude \u2018quoted\u2019',
    "claude 'not closed",
    '',
  ]) {
    assert.equal(powershellWords(line), null, line)
  }
})

test('a quoted program is called by PowerShell, not read as a text', () => {
  assert.equal(powershellLine('"C:\\My Tools\\claude.exe" --model opus'), '& "C:\\My Tools\\claude.exe" --model opus')
  assert.equal(powershellLine("'C:\\It''s here\\claude.exe'"), "& 'C:\\It''s here\\claude.exe'")
  assert.deepEqual(windowsTerminalLine('"C:\\My Tools\\claude.exe" auth login'), { line: '& "C:\\My Tools\\claude.exe" auth login', windowsShell: 'powershell' })
  assert.deepEqual(windowsTerminalLine('claude auth login'), { line: 'claude auth login' })
  for (const line of ['claude --model opus', 'node "C:\\a b\\run.mjs"', '& "C:\\My Tools\\claude.exe"', '"text" | claude', '"open']) {
    assert.equal(powershellLine(line), line, line)
  }
})
