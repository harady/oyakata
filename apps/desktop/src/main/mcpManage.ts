import { lstat, mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { insidePath, isNetworkPath, mcpAddArgs, mcpjsonServerDisabled, mcpLoginArgs, mcpLogoutArgs, mcpRemoveArgs, parseMcpList, type AppSettings, type McpAddRequest, type McpScope, withMcpjsonServerSwitch } from '@oyakata/core'
import type { McpListResult, McpResult } from '../shared/api'
import { spawnHidden } from '../shared/hiddenChild'
import { startAsSession } from '../shared/sessionPriority'
import { folderOk } from './changes'
import { realPlace } from './drivePath'
import { folderTrusted, TRUST_FIRST } from './folderTrust'
import { pipeCommand } from './pipeCommand'
import { readBoundedFile } from './readBoundedFile'

const LIST_MS = 60_000
const CHANGE_MS = 60_000
const LOGIN_MS = 5 * 60_000
const MAX_OUTPUT = 256 * 1024

interface Agent { command: string; env: NodeJS.ProcessEnv; settings?: AppSettings }

/** Runs `claude <args>` in the folder with the person's own sign-in and settings; the CLI does the work. */
async function runClaude(agent: Agent, folder: string, args: string[], timeoutMs: number): Promise<{ code: number | null; output: string }> {
  // `mcp list` starts the servers the folder sets up, and signing in may run a command of theirs.
  if (!(await folderTrusted(agent.settings, 'claude', folder, agent.env))) return { code: null, output: TRUST_FIRST }
  const { file, args: lead } = pipeCommand(agent.command || 'claude', agent.env)
  const child = startAsSession(() => spawnHidden(file, [...lead, ...args], { cwd: folder, env: agent.env }))
  let output = ''
  const take = (data: string) => { if (output.length < MAX_OUTPUT) output += data }
  child.stdout?.setEncoding('utf8').on('data', take)
  child.stderr?.setEncoding('utf8').on('data', take)
  child.stdin?.end()
  return await new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill(); resolve({ code: null, output }) }, timeoutMs)
    child.once('error', () => { clearTimeout(timer); resolve({ code: null, output }) })
    child.once('close', (code) => { clearTimeout(timer); resolve({ code, output }) })
  })
}

function failure(output: string): { ok: false; error: string } {
  const text = output.replace(/\u001b\[[0-9;]*m/g, '').trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ').slice(0, 400)
  return { ok: false, error: text }
}

async function localSettings(folder: string): Promise<{ file: string; value: Record<string, unknown> } | null> {
  const root = await realPlace(folder).catch(() => null)
  if (!root || isNetworkPath(root)) return null
  const file = join(root, '.claude', 'settings.local.json')
  const dir = await realPlace(dirname(file)).catch(() => null)
  if (dir && !insidePath(relative(root, dir))) return null
  const stat = await lstat(file).catch(() => null)
  if (stat && !stat.isFile()) return null
  if (!stat) return { file, value: {} }
  const bytes = await readBoundedFile(file, 256 * 1024)
  if (!bytes) return null
  try {
    const parsed = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? { file, value: parsed as Record<string, unknown> } : null
  } catch {
    return null
  }
}

async function projectServerNames(folder: string): Promise<Set<string>> {
  const root = await realPlace(folder).catch(() => null)
  if (!root || isNetworkPath(root)) return new Set()
  const bytes = await readBoundedFile(join(root, '.mcp.json'), 256 * 1024).catch(() => null)
  try {
    const parsed = bytes ? JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')) as { mcpServers?: unknown } : null
    const servers = parsed?.mcpServers
    return new Set(servers && typeof servers === 'object' ? Object.keys(servers) : [])
  } catch {
    return new Set()
  }
}

export async function mcpList(folder: unknown, agent: Agent): Promise<McpListResult> {
  if (!folderOk(folder)) return { ok: false, error: '' }
  const { code, output } = await runClaude(agent, folder, ['mcp', 'list'], LIST_MS)
  const rows = parseMcpList(output)
  if (code !== 0 && !rows.length) return { ok: false, error: failure(output).error }
  const [declared, settings] = await Promise.all([projectServerNames(folder), localSettings(folder)])
  return {
    ok: true,
    servers: rows.map((row) => {
      const project = declared.has(row.name)
      return { ...row, project, off: project && !!settings && mcpjsonServerDisabled(settings.value, row.name) }
    }),
  }
}

async function change(folder: unknown, agent: Agent, args: string[] | null, timeoutMs = CHANGE_MS): Promise<McpResult> {
  if (!folderOk(folder) || !args) return { ok: false, error: '' }
  const { code, output } = await runClaude(agent, folder, args, timeoutMs)
  return code === 0 ? { ok: true } : failure(output)
}

export const mcpAdd = (folder: unknown, req: McpAddRequest, agent: Agent) => change(folder, agent, mcpAddArgs(req))
export const mcpRemove = (folder: unknown, name: string, scope: McpScope | undefined, agent: Agent) => change(folder, agent, mcpRemoveArgs(name, scope))
export const mcpLogin = (folder: unknown, name: string, agent: Agent) => change(folder, agent, mcpLoginArgs(name), LOGIN_MS)
export const mcpLogout = (folder: unknown, name: string, agent: Agent) => change(folder, agent, mcpLogoutArgs(name))

/**
 * Turns a server declared in the folder's `.mcp.json` on or off for this person. The CLI has no
 * command for it, so it is Claude Code's documented `disabledMcpjsonServers` in the folder's own
 * local settings (the file it keeps out of version control), never the user-wide settings.
 */
export async function mcpSwitch(folder: unknown, name: string, enabled: boolean): Promise<McpResult> {
  if (!folderOk(folder) || !(await projectServerNames(folder)).has(name)) return { ok: false, error: '' }
  const current = await localSettings(folder)
  const next = current ? withMcpjsonServerSwitch(current.value, name, enabled) : null
  if (!current || !next) return { ok: false, error: '' }
  try {
    await mkdir(dirname(current.file), { recursive: true })
    const temp = `${current.file}.${process.pid}.tmp`
    await writeFile(temp, JSON.stringify(next, null, 2) + '\n', 'utf8')
    await rename(temp, current.file)
    return { ok: true }
  } catch {
    return { ok: false, error: '' }
  }
}
