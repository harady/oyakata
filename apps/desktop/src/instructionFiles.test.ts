import assert from 'node:assert/strict'
import { test } from 'node:test'
import { claudeMemoryFile, instructionCandidates } from './main/instructionFilePaths.ts'

test('the memory file is where Claude Code keeps it for the folder', () => {
  assert.equal(claudeMemoryFile('/work/my app', '/home/a/.claude').replace(/\\/g, '/'), '/home/a/.claude/projects/-work-my-app/memory/MEMORY.md')
})

test('the instruction files are the well-known names, in the project, the home folders and memory', () => {
  const rows = instructionCandidates('/w', '/h', '/h/.claude', '/h/.codex').map((r) => [r.scope, r.name, r.create])
  assert.deepEqual(rows, [
    ['project', 'AGENTS.md', true],
    ['project', 'CLAUDE.md', true],
    ['project', 'CLAUDE.local.md', false],
    ['project', 'GEMINI.md', false],
    ['user', '~/.claude/CLAUDE.md', false],
    ['user', '~/.codex/AGENTS.md', false],
    ['user', '~/.gemini/AGENTS.md', false],
    ['memory', 'MEMORY.md', false],
  ])
})
