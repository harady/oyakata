import { lstat, opendir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { insidePath, isNetworkPath } from '@oyakata/core'
import { folderOk } from './changes'
import { realPlace } from './drivePath'
import { readBoundedFile } from './readBoundedFile'
import type { ProjectTools } from '../shared/api'

const MAX_ENTRIES = 100
const MAX_CONFIG_BYTES = 256 * 1024

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

async function projectPath(root: string, path: string): Promise<string | null> {
  const real = await realPlace(join(root, path)).catch(() => null)
  return real && !isNetworkPath(real) && insidePath(relative(root, real)) ? real : null
}

async function config(root: string, path: string): Promise<Record<string, unknown>> {
  try {
    const file = await projectPath(root, path)
    if (!file || !(await lstat(file)).isFile()) return {}
    const bytes = await readBoundedFile(file, MAX_CONFIG_BYTES)
    return bytes ? record(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))) : {}
  } catch {
    return {}
  }
}

async function skills(root: string, source: string): Promise<ProjectTools['skills']> {
  const path = await projectPath(root, source)
  const dir = path ? await opendir(path).catch(() => null) : null
  const found: ProjectTools['skills'] = []
  if (!dir) return found
  let checked = 0
  for await (const entry of dir) {
    if (++checked > MAX_ENTRIES) break
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
    const manifest = await projectPath(root, join(source, entry.name, 'SKILL.md'))
    if (manifest && (await lstat(manifest).catch(() => null))?.isFile()) found.push({ name: entry.name, source })
  }
  return found.sort((a, b) => a.name.localeCompare(b.name))
}

/** Only the project files of a session, with names and declared plugin switches as the result. */
export async function projectTools(folder: unknown): Promise<ProjectTools | null> {
  if (!folderOk(folder)) return null
  const root = await realPlace(folder).catch(() => null)
  if (!root || isNetworkPath(root)) return null
  const [mcp, shared, local, claude, codex] = await Promise.all([
    config(root, '.mcp.json'),
    config(root, '.claude/settings.json'),
    config(root, '.claude/settings.local.json'),
    skills(root, '.claude/skills'),
    skills(root, '.agents/skills'),
  ])
  const plugins = new Map<string, boolean>()
  for (const settings of [shared, local]) {
    for (const [name, value] of Object.entries(record(settings.enabledPlugins))) {
      if (name && typeof value === 'boolean') plugins.set(name, value)
    }
  }
  return {
    servers: Object.keys(record(mcp.mcpServers)).filter(Boolean).sort().slice(0, MAX_ENTRIES),
    skills: [...claude, ...codex],
    plugins: [...plugins].sort(([a], [b]) => a.localeCompare(b)).slice(0, MAX_ENTRIES).map(([name, enabled]) => ({ name, enabled })),
  }
}
