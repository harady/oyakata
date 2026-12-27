// Codex's MCP servers, listed and changed by Codex itself, when the person asks for it. What it prints
// can hold the values of variables, so none of it is shown or logged, in a failure neither.

import {
  codexInitializeLines, codexMcpAddEdit, codexMcpPlaces, codexMcpRemoveEdit, codexMcpSwitchEdit, codexRequestLine, codexServerDeclineLine,
  isValidMcpName, JsonLineSplitter, parseCodexMcpList, type AppSettings, type CodexConfigEdit,
} from '@oyakata/core'
import type { CodexMcpChange, CodexMcpListResult, McpResult } from '../shared/api'
import type { StartPiped } from '../shared/pipedProgram'
import { folderOk } from './changes'
import { folderTrusted, TRUST_FIRST } from './folderTrust'
import { sideProgramHere } from './sideProgram'

const ASK_MS = 60_000
const LOGIN_MS = 5 * 60_000
const MAX_OUTPUT = 4 * 1024 * 1024

export interface CodexAgent { command: string; env: NodeJS.ProcessEnv; settings?: AppSettings; version: string }

/** What stops a change, in words the app has; anything else is told as "could not be made". */
class Refused extends Error {}

/** Runs `codex <args>` to its end: what it printed, or null when it failed. */
export function runToEnd(start: StartPiped, args: string[], ms: number): Promise<string | null> {
  return new Promise((resolve) => {
    let output = ''
    const program = start(args, {
      output: (text) => { if (output.length < MAX_OUTPUT) output += text },
      ended: (code) => { clearTimeout(timer); resolve(code === 0 ? output : null) },
    })
    const timer = setTimeout(() => { program.stop(); resolve(null) }, ms)
    program.end()
  })
}

type Ask = (method: string, params: Record<string, unknown>) => Promise<unknown>

/** Speaks with a `codex app-server` of its own for as long as `use` takes. A refusal of Codex's fails it. */
async function withServer<T>(start: StartPiped, version: string, use: (ask: Ask) => Promise<T>): Promise<T> {
  const lines = new JsonLineSplitter()
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (why: Error) => void }>()
  let nextId = 2
  let gone = false
  const giveUp = () => {
    gone = true
    for (const { reject } of waiting.values()) reject(new Error('ended'))
    waiting.clear()
  }
  const program = start(['app-server'], {
    ended: giveUp,
    output: (data) => {
      for (const line of lines.push(data)) {
        let message: { id?: unknown; method?: unknown; result?: unknown; error?: { data?: { config_write_error_code?: unknown } } } | null
        try { message = JSON.parse(line) as typeof message } catch { continue }
        if (!message || typeof message !== 'object') continue
        const { id } = message
        if (typeof message.method === 'string') {
          if (typeof id === 'number' || typeof id === 'string') program.write(codexServerDeclineLine(id, message.method) + '\n')
          continue
        }
        const asked = typeof id === 'number' ? waiting.get(id) : undefined
        if (!asked) continue
        waiting.delete(id as number)
        if (!message.error) asked.resolve(message.result)
        else asked.reject(message.error.data?.config_write_error_code === 'configVersionConflict'
          ? new Refused('The settings of Codex were changed at the same time. Try again.') : new Error('refused'))
      }
    },
  })
  const answer = (id: number, line: string) => new Promise<unknown>((resolve, reject) => {
    if (gone) return reject(new Error('ended'))
    waiting.set(id, { resolve, reject })
    program.write(line + '\n')
  })
  const timer = setTimeout(giveUp, ASK_MS)
  try {
    const [hello, ready] = codexInitializeLines(1, version)
    await answer(1, hello!)
    program.write(ready! + '\n')
    return await use((method, params) => {
      const id = nextId++
      return answer(id, codexRequestLine(id, method, params))
    })
  } finally {
    clearTimeout(timer)
    program.stop()
  }
}

const failed = (why?: unknown): { ok: false; error: string } => ({ ok: false, error: why instanceof Refused ? why.message : '' })

/** How to start Codex in the folder, or why it is not started there. */
async function startIn(folder: unknown, agent: CodexAgent): Promise<{ cwd: string; start: StartPiped } | { error: string }> {
  if (!folderOk(folder)) return { error: '' }
  // As for Claude Code's servers: nothing is run in a folder the person has not trusted.
  if (!(await folderTrusted(agent.settings, 'codex', folder, agent.env))) return { error: TRUST_FIRST }
  return { cwd: folder, start: sideProgramHere(agent.command || 'codex', folder, agent.env) }
}

const readConfig = (ask: Ask, cwd: string) => ask('config/read', { cwd, includeLayers: true })

export async function codexMcpList(folder: unknown, agent: CodexAgent): Promise<CodexMcpListResult> {
  const at = await startIn(folder, agent)
  if ('error' in at) return { ok: false, error: at.error }
  try {
    const [output, read] = await Promise.all([
      runToEnd(at.start, ['mcp', 'list', '--json'], ASK_MS),
      withServer(at.start, agent.version, (ask) => readConfig(ask, at.cwd)),
    ])
    const servers = output === null ? null : parseCodexMcpList(output, read)
    return servers ? { ok: true, servers } : failed()
  } catch (why) {
    return failed(why)
  }
}

function editOf(change: CodexMcpChange): CodexConfigEdit | null {
  if (change.kind === 'add') return codexMcpAddEdit(change.server)
  if (change.kind === 'remove') return codexMcpRemoveEdit(change.name)
  return change.kind === 'switch' && typeof change.on === 'boolean' ? codexMcpSwitchEdit(change.name, change.on) : null
}

/** Makes one change the person pressed for. It holds for every folder: Codex keeps these servers in the person's own settings. */
export async function codexMcpChange(folder: unknown, change: CodexMcpChange, agent: CodexAgent): Promise<McpResult> {
  const signing = change?.kind === 'login' || change?.kind === 'logout'
  const edit = change && !signing ? editOf(change) : null
  if (!change || (signing ? !isValidMcpName(change.name) : !edit)) return failed()
  const at = await startIn(folder, agent)
  if ('error' in at) return { ok: false, error: at.error }
  try {
    if (signing) return await runToEnd(at.start, ['mcp', change.kind, change.name], LOGIN_MS) === null ? failed() : { ok: true }
    await withServer(at.start, agent.version, async (ask) => {
      const { places, own, version } = codexMcpPlaces(await readConfig(ask, at.cwd))
      // Codex would write over one of the same name without asking.
      if (change.kind === 'add' && places.has(change.server.name)) throw new Refused('A server with this name is already set up.')
      if (change.kind !== 'add' && !own.has(change.name)) throw new Error('not theirs')
      await ask('config/batchWrite', { edits: [edit], ...(version ? { expectedVersion: version } : {}) })
    })
    return { ok: true }
  } catch (why) {
    return failed(why)
  }
}
