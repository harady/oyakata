import { join } from 'node:path'
import type { InstructionFile } from '../shared/api'

/** Read by Claude Code, Grok Build and Antigravity CLI (and Codex, for AGENTS.md), in the project's folder. */
export const PROJECT_FILES: readonly { name: string; create: boolean }[] = [
  { name: 'AGENTS.md', create: true },
  { name: 'CLAUDE.md', create: true },
  { name: 'CLAUDE.local.md', create: false },
  { name: 'GEMINI.md', create: false },
]

/** Where Claude Code keeps what it has learned about a folder (its auto memory index). */
export function claudeMemoryFile(root: string, claudeHome: string): string {
  return join(claudeHome, 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'), 'memory', 'MEMORY.md')
}

/** The candidates, in the order they are shown. `create` is whether a missing one can be made here. */
export function instructionCandidates(root: string, home: string, claudeHome: string, codexHome: string, memoryRoot = root): (Omit<InstructionFile, 'exists'> & { create: boolean })[] {
  return [
    ...PROJECT_FILES.map(({ name, create }) => ({ scope: 'project' as const, name, path: join(root, name), create })),
    { scope: 'user', name: '~/.claude/CLAUDE.md', path: join(claudeHome, 'CLAUDE.md'), create: false },
    { scope: 'user', name: '~/.codex/AGENTS.md', path: join(codexHome, 'AGENTS.md'), create: false },
    { scope: 'user', name: '~/.gemini/AGENTS.md', path: join(home, '.gemini', 'AGENTS.md'), create: false },
    { scope: 'memory', name: 'MEMORY.md', path: claudeMemoryFile(memoryRoot, claudeHome), create: false },
  ]
}
