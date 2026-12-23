import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cmdShimTarget, codexGuideConfig, npmCmdShimTarget, commandWords, powershellLine, powershellWords, quoteShellArg } from './index.ts'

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

test('a command file that is not npm’s, or points outside its folder, is not read', () => {
  assert.equal(cmdShimTarget('@echo off\r\nclaude.exe %*\r\n'), null)
  assert.equal(cmdShimTarget('"%dp0%\\..\\other\\cli.js" %*'), null)
  assert.equal(cmdShimTarget('"%dp0%\\node.exe" %*'), null)
})

test('for another machine, a command file is read only when it is npm’s as a whole', () => {
  assert.deepEqual(npmCmdShimTarget(NODE_SHIM), cmdShimTarget(NODE_SHIM))
  assert.deepEqual(npmCmdShimTarget(EXE_SHIM), cmdShimTarget(EXE_SHIM))
  const start = '"%_prog%"  "%dp0%\\cli.js" %*'
  const head = '@ECHO off\r\nSET dp0=%~dp0\r\nSET "_prog=node"\r\n'
  assert.deepEqual(npmCmdShimTarget(head + start + '\r\n'), { script: 'cli.js' })
  // It runs something first,
  assert.equal(npmCmdShimTarget(head + 'node "%~dp0\\setup.js"\r\n' + start + '\r\n'), null)
  // names in a remark what it no longer starts,
  assert.equal(npmCmdShimTarget(head + start + '\r\nrem "%_prog%"  "%dp0%\\old.js" %*\r\n'), null)
  assert.equal(npmCmdShimTarget(head + 'rem ' + start + '\r\n"%dp0%\\new.exe" %*\r\n'), null)
  // or sets what its agent reads.
  assert.equal(npmCmdShimTarget(head + 'SET CLAUDE_CONFIG_DIR=%~dp0\\config\r\n' + start + '\r\n'), null)
  // Two that start something: which goes is not known.
  assert.equal(npmCmdShimTarget(head + start + '\r\n' + start + '\r\n'), null)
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
  for (const line of ['claude --model opus', 'node "C:\\a b\\run.mjs"', '& "C:\\My Tools\\claude.exe"', '"text" | claude', '"open']) {
    assert.equal(powershellLine(line), line, line)
  }
})
