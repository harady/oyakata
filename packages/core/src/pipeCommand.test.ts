import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cmdShimTarget, commandWords } from './index.ts'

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
