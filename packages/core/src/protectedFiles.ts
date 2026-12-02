// Files that change how an agent runs (its tools, its permissions, its hooks): the editor shows
// them to read, and does not let them be changed there, as the desktop apps of the agents do.

/** Whether a file is one of those: the project's `.mcp.json` and `.claude/settings.json`. */
export function isProtectedFile(path: string): boolean {
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean)
  const name = parts[parts.length - 1]?.toLowerCase()
  if (name === '.mcp.json') return true
  return name === 'settings.json' && parts[parts.length - 2]?.toLowerCase() === '.claude'
}
