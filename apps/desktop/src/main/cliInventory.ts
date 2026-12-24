import { basename } from 'node:path'
import {
  defaultVendor, githubWorkItem, projectKey, SESSION_NEW_AGENTS, vendorById, vendorCommand,
  type AppState, type CliInventoryRequest, type CliReply, type Session,
} from '@oyakata/core'
import type { WorktreeList } from '../shared/api'
import { checkoutByPath, currentCheckout, selectCheckout } from './cliWorktrees'
import { realPlace } from './drivePath'
import { canStart } from './hiddenRun'
import { isLocalPath } from './pathChecks'
import { listRepositoryCheckouts, sameFolder } from './worktrees'

interface RunningSession {
  folder: string
  terminal: boolean
}

function listing<Row>(rows: readonly Row[], json: boolean, line: (row: Row) => string, empty: string): CliReply {
  return { ok: true, message: json ? JSON.stringify(rows, null, 2) : rows.length ? rows.map(line).join('\n') : empty }
}

function installedAgents(settings: AppState['settings'], json: boolean): CliReply {
  const chosen = defaultVendor(settings)
  const rows = SESSION_NEW_AGENTS
    .filter((id) => id !== 'shell' && canStart(vendorCommand(settings, id)))
    .map((id) => ({ id, name: vendorById(id).label, default: id === chosen }))
  return listing(rows, json, (row) => `${row.id}\t${row.name}${row.default ? ' (default)' : ''}`, 'No installed agents found')
}

/** The app's known project folders, resolved locally with the same Git rules as worktree list. */
async function repositories(state: AppState, json: boolean): Promise<CliReply> {
  const folders = [
    ...state.sessions.filter((session) => !session.draft && !session.archived).map((session) => session.worktree?.root ?? session.cwd),
    ...(state.settings?.repositoryPreferences ?? []).map((preference) => preference.folder),
  ].filter(isLocalPath)
  const key = (folder: string) => projectKey(folder, process.platform)
  const roots = new Map<string, { name: string; path: string }>()
  for (const folder of new Map(folders.map((folder) => [key(folder), folder])).values()) {
    if (roots.has(key(folder))) continue
    const repo = await listRepositoryCheckouts(folder)
    if (repo) roots.set(key(repo.root), { name: basename(repo.root), path: repo.root })
  }
  const rows = [...roots.values()].sort((a, b) => a.path.localeCompare(b.path))
  return listing(rows, json, (row) => `${JSON.stringify(row.name)}\t${JSON.stringify(row.path)}`, 'No local repositories found')
}

async function references(repo: WorktreeList, sessions: Session[], from: string, selector: string, json: boolean): Promise<CliReply> {
  const checkout = await selectCheckout(from, repo.worktrees, selector)
  if (!checkout) return { ok: false, message: "oyakata: no matching checkout in this session's Git repository" }
  // A session keeps its worktree by the path its project was opened with, which may go through a link.
  const isRoot = async (root: string) => sameFolder(root, repo.root) || sameFolder(await realPlace(root).catch(() => root), await realPlace(repo.root).catch(() => repo.root))
  const unique = new Map<string, NonNullable<ReturnType<typeof githubWorkItem>>>()
  for (const { draft, worktree: tree } of sessions) {
    const link = githubWorkItem(tree?.githubLink)
    if (draft || !tree || !link || tree.branch !== checkout.branch || !isLocalPath(tree.root) || !isLocalPath(tree.path)) continue
    if ((await isRoot(tree.root)) && (await checkoutByPath(repo.worktrees, tree.path)) === checkout) unique.set(link.url.toLowerCase(), link)
  }
  return listing([...unique.values()], json, (link) => link.url, 'No saved links for this checkout')
}

export async function inventoryCommand(
  request: CliInventoryRequest,
  state: AppState | null,
  home: string | undefined,
  from: string | undefined,
  running: (session: Session) => RunningSession | undefined,
): Promise<CliReply> {
  if (!state) return { ok: false, message: 'oyakata: the app is still loading' }
  if (request.what === 'agents') return installedAgents(state.settings, request.json)
  if (request.what === 'repos') return repositories(state, request.json)

  const live = () => state.sessions.flatMap((session) => {
    if (session.draft || session.archived) return []
    const process = running(session)
    if (!process) return []
    return [{ id: session.id, name: session.title, agent: session.vendor, ...process }]
  })
  if (request.what === 'terminals') {
    const terminals = live().filter((row) => row.terminal).map(({ terminal: _terminal, ...row }) => row)
    return listing(terminals, request.json, (row) => `${row.id}\t${JSON.stringify(row.name)}\t${row.agent}\t${JSON.stringify(row.folder)}`, 'No running terminals')
  }
  if (!home) return { ok: false, message: 'oyakata: the folder of this session is not known' }
  const repo = await listRepositoryCheckouts(home)
  if (!repo?.worktrees.length) return { ok: false, message: "oyakata: could not list checkouts of this session's Git repository" }
  if (request.what === 'references') return references(repo, state.sessions, from ?? home, request.selector, request.json)
  const sessionIdsByPath = new Map(repo.worktrees.map((checkout) => [checkout.path, [] as string[]]))
  const byFolder = new Map<string, Awaited<ReturnType<typeof currentCheckout>>>()
  for (const { id, folder } of live()) {
    if (!byFolder.has(folder)) byFolder.set(folder, await currentCheckout(folder, repo.worktrees))
    const checkout = byFolder.get(folder)
    if (checkout) sessionIdsByPath.get(checkout.path)?.push(id)
  }
  const occupied = repo.worktrees
    .map((checkout) => ({ ...checkout, sessionIds: sessionIdsByPath.get(checkout.path) ?? [] }))
    .filter((checkout) => checkout.sessionIds.length > 0)
  return listing(occupied, request.json, (row) =>
    `${row.branch || '(detached)'}\t${JSON.stringify(row.path)}\t${row.sessionIds.join(', ')}`, 'No checkouts with running sessions')
}
