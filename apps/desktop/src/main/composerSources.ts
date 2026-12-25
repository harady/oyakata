// What the chat message box's pickers list: an agent's own commands and
// skills found on disk (the built-in commands come from core). The files of a
// session's folder are in folderSearch.ts. Only read; nothing here is ever written.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readFrontMatter, type CommandItem } from '@oyakata/core'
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

/** The commands and skills an agent has on disk, for the user (in the folder of the session's account) and for the session's folder. */
export function discoveredCommands(vendor: string, cwd: string, account?: string): CommandItem[] {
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
    return commandFiles(join(home, 'prompts'), 'prompts:')
  }
  return []
}
