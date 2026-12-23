// What the chat message box's pickers list: an agent's own commands and
// skills found on disk (the built-in commands come from core), and the files
// of a session's folder. Only read; nothing here is ever written.

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { readBoundedFile } from './readBoundedFile'
import { basename, join, relative, sep } from 'node:path'
import { insidePath, isNetworkPath, readFrontMatter, type CommandItem } from '@oyakata/core'
import { git, GIT_LEFT_OUT } from './worktrees'
import { folderOk } from './changes'
import { onItsDrive } from './drivePath'
import type { FileContentMatch, FileContentSearch } from '../shared/api'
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

/** A walk of a folder without git (done in the main process) lists at most this many files. */
const FILE_LIMIT = 20000
/** What git lists is cut at this many, far above a very large repository (100,000 files); matching them takes about 60 ms. */
const GIT_FILE_LIMIT = 200_000
const SKIP = new Set(['.git', 'node_modules', 'dist', 'out', 'build', '.next', '.cache', '__pycache__', '.venv'])

/** Files under a folder without git: a walk that leaves out build output and dependencies. */
function walk(root: string): string[] {
  const out: string[] = []
  const stack = [root]
  while (stack.length && out.length < FILE_LIMIT) {
    const dir = stack.pop()!
    let list: import('node:fs').Dirent[]
    try {
      list = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const d of list) {
      if (d.isDirectory()) {
        if (!SKIP.has(d.name) && !d.name.startsWith('.')) stack.push(join(dir, d.name))
      } else if (d.isFile()) {
        out.push(relative(root, join(dir, d.name)).split(sep).join('/'))
        if (out.length >= FILE_LIMIT) break
      }
    }
  }
  return out
}

/**
 * The files of a folder, relative to it, with `/` between parts: in a git
 * repository the tracked and new files that are not ignored (as git sees
 * them), elsewhere a walk of the folder.
 */
export async function folderFiles(cwd: string): Promise<string[]> {
  // Through the app's one way of running git (see worktrees.ts): no command the repository's
  // configuration names runs, and nothing is read while the folder is being taken away.
  const listed = await git(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], 15_000, undefined, { optional: true })
  if (listed.ok) return listed.out.split('\0').filter(Boolean).slice(0, GIT_FILE_LIMIT)
  return listed.err === GIT_LEFT_OUT ? [] : walk(cwd)
}

/** Find literal words in ordinary files of one session's folder. Keep the work and the reply bounded. */
export async function findFileContents(folder: unknown, query: unknown): Promise<FileContentSearch> {
  const matches: FileContentMatch[] = []
  if (!folderOk(folder) || typeof query !== 'string' || !query.trim() || query.length > 200 || /[\0\r\n]/.test(query)) {
    return { matches, partial: false }
  }
  const root = await realpath(folder)
  if (isNetworkPath(await onItsDrive(folder, root))) return { matches, partial: false }
  const files = [...new Set(await folderFiles(root))]
  const limit = 2_000
  const maxFileBytes = 512 * 1024
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(escape(query), 'iu')
  let bytesLeft = 32 * 1024 * 1024
  let partial = files.length > limit
  for (const path of files.slice(0, limit)) {
    if (!insidePath(path)) continue
    let data: Buffer | null
    try {
      const real = await realpath(join(root, path))
      if (!insidePath(relative(root, real).split(sep).join('/'))) continue
      const info = await stat(real)
      if (!info.isFile()) continue
      if (info.size > maxFileBytes) { partial = true; continue }
      if (info.size > bytesLeft) return { matches, partial: true }
      data = await readBoundedFile(real, Math.min(maxFileBytes, bytesLeft))
    } catch {
      continue
    }
    if (!data) continue
    bytesLeft -= data.length
    if (data.includes(0)) continue
    const source = data.toString('utf8').replace(/^\uFEFF/, '')
    const lines = source.split(/\r\n|\n|\r/)
    let revision: string | undefined
    for (let line = 0; line < lines.length; line++) {
      const text = lines[line]!
      const hit = pattern.exec(text)
      if (!hit) continue
      const start = Math.max(0, hit.index - 45)
      const end = hit.index + 120
      revision ??= createHash('sha256').update(source).digest('hex')
      matches.push({ path, line: line + 1, column: hit.index + 1, text: hit[0], revision,
        excerpt: (start ? '…' : '') + text.slice(start, end) + (text.length > end ? '…' : '') })
      if (matches.length === 100) return { matches, partial: true }
    }
  }
  return { matches, partial }
}

/** A small picture of an image file for the message box, as a data URL; null when it is not one or too large. */
export async function imagePreview(path: string): Promise<string | null> {
  // SVG too: it is shown in an <img>, where its scripts do not run.
  const types: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' }
  const type = types[basename(path).split('.').pop()?.toLowerCase() ?? '']
  if (!type) return null
  try {
    // Looked at before it is read: a huge file, or a pipe or device named like an image,
    // would otherwise hold up the app while it is read.
    if (!(await stat(path)).isFile()) return null
    const bytes = await readBoundedFile(path, IMAGE_PREVIEW_MAX)
    return bytes ? `data:${type};base64,${bytes.toString('base64')}` : null
  } catch {
    return null
  }
}

/** Largest image shown in the app (a message box thumbnail, the image viewer); a larger one opens elsewhere. */
const IMAGE_PREVIEW_MAX = 8 * 1024 * 1024
