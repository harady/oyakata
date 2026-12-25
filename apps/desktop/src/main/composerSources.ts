// What the chat message box's pickers list: an agent's own commands and
// skills found on disk (the built-in commands come from core). The files of a
// session's folder are in folderSearch.ts. Only read; nothing here is ever written.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { codexSkillToken, readFrontMatter, type CommandItem } from '@oyakata/core'
import { claudeHome, codexHome } from './vendorHome.ts'

function readText(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

function entries(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** Markdown command files: `<dir>/<name>.md` is `/<prefix><name>`. */
function commandFiles(dir: string, prefix = ''): CommandItem[] {
  return entries(dir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => ({ name: `${prefix}${f.slice(0, -3)}`, description: readFrontMatter(readText(join(dir, f)) ?? '')?.description, kind: 'command' as const }))
}

/** Skills: `<dir>/<folder>/SKILL.md`, named by its front matter or its folder. */
function skillFolders(dir: string): CommandItem[] {
  const out: CommandItem[] = []
  for (const folder of entries(dir)) {
    const text = readText(join(dir, folder, 'SKILL.md'))
    if (text === null) continue
    const meta = readFrontMatter(text)
    out.push({ name: meta?.name || folder, description: meta?.description, kind: 'skill' })
  }
  return out
}

/** Where a repository keeps skills for any agent: `.agents/skills` in the session's folder and in those above it, up to the repository's root. */
function sharedSkillFolders(cwd: string): string[] {
  const above: string[] = []
  for (let at = cwd; ; at = dirname(at)) {
    above.push(join(at, '.agents', 'skills'))
    if (existsSync(join(at, '.git'))) return above
    // Not in a repository: only the folder itself.
    if (dirname(at) === at) return above.slice(0, 1)
  }
}

/**
 * The commands and skills an agent has on disk, for the user (in the folder of the session's account) and
 * for the session's folder. `skills`: those a running Codex chat listed itself, in place of the ones found here.
 */
export function discoveredCommands(vendor: string, cwd: string, account?: string, skills?: CommandItem[] | null): CommandItem[] {
  if (vendor === 'claude') {
    const home = account ?? claudeHome()
    return [
      ...commandFiles(join(cwd, '.claude', 'commands')),
      ...skillFolders(join(cwd, '.claude', 'skills')),
      ...commandFiles(join(home, 'commands')),
      ...skillFolders(join(home, 'skills')),
    ]
  }
  if (vendor === 'codex') {
    const home = account ?? codexHome()
    const found = () => [...sharedSkillFolders(cwd), join(homedir(), '.agents', 'skills'), join(home, 'skills'), join(home, 'skills', '.system')]
      .flatMap(skillFolders).map((skill) => ({ ...skill, token: codexSkillToken(skill.name) }))
    return [...commandFiles(join(home, 'prompts'), 'prompts:'), ...(skills ?? found())]
  }
  return []
}
