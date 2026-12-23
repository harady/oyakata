import { setTimeout as delay } from 'node:timers/promises'
import { codexInitializeLines, codexRequestLine, codexServerDeclineLine, codexUserInput, isValidVendorSessionId, JsonLineSplitter } from '@oyakata/core'
import type { CodexSideQuestion, CodexSideReply } from '../shared/api'
import { killTree } from '../shared/childEnd'
import { spawnHidden } from '../shared/hiddenChild'
import { startAsSession } from '../shared/sessionPriority'
import { pipeCommand } from './pipeCommand'

const timeoutMs = 120_000
const maxAnswer = 64 * 1024
const active = new Map<string, { id: string; stop: AbortController }>()

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

/** The read-only sandbox covers local commands, but extension and MCP tools can run outside it. */
function sideConfig(config: Record<string, unknown>): Record<string, unknown> | undefined {
  const servers = config.mcp_servers === undefined ? {} : asObject(config.mcp_servers)
  if (!servers) return
  return {
    mcp_servers: Object.fromEntries(Object.keys(servers).map(name => [name, { enabled: false }])),
    'agents.enabled': false,
    'features.apps': false,
    'features.browser_use': false,
    'features.code_mode': false,
    'features.code_mode_only': false,
    'features.computer_use': false,
    'features.goals': false,
    'features.hooks': false,
    'features.image_generation': false,
    'features.memories': false,
    'features.plugins': false,
    'features.request_permissions_tool': false,
    'features.shell_snapshot': false,
    'features.shell_tool': false,
    'features.standalone_web_search': false,
    'features.view_image': false,
    'tools.experimental_request_user_input.enabled': false,
    'tools.update_plan.enabled': false,
    web_search: 'disabled',
  }
}

export function cancelCodexSideQuestion(sessionId: string, id?: string): void {
  const question = active.get(sessionId)
  if (question && (id === undefined || id === question.id)) question.stop.abort()
}

/** The side server has no link to the session host or the main chat's status and event handlers. */
export async function askCodexSideQuestion(
  req: CodexSideQuestion,
  { cwd, command, env, version }: { cwd: string; command: string; env: NodeJS.ProcessEnv; version: string },
): Promise<CodexSideReply> {
  if (!isValidVendorSessionId(req.threadId) || !req.model || !req.question.trim() || req.question.length > 8000) return { ok: false, error: 'not-ready' }
  if (active.has(req.sessionId)) return { ok: false, error: 'busy' }
  const stop = new AbortController()
  active.set(req.sessionId, { id: req.id, stop })
  const timeout = setTimeout(() => stop.abort(), timeoutMs)

  try {
    const { file, args } = pipeCommand(command || 'codex', env, { args: ['app-server'], cwd })
    // As a session's agent is: below normal priority unless turned off (see sessionPriority.ts).
    const child = startAsSession(() => spawnHidden(file, args, { cwd, env }))
    const lines = new JsonLineSplitter()
    let nextId = 2
    let forkId: string | undefined
    let turnId: string | undefined
    let answer = ''
    let finishedTurn: Record<string, unknown> | undefined
    const pending = new Map<number, (value: unknown) => void>()
    let finish!: (result: CodexSideReply) => void
    const done = new Promise<CodexSideReply>(resolve => { finish = resolve })
    const fail = () => finish({ ok: false, error: 'failed' })
    const abort = () => finish({ ok: false, error: 'stopped' })
    const write = (line: string) => child.stdin?.write(line + '\n')
    const checkTurn = () => {
      if (turnId === undefined || finishedTurn?.id !== turnId) return
      if (finishedTurn.status !== 'completed' || !answer.trim()) fail()
      else finish({ ok: true, answer: answer.trim() })
    }
    const request = (method: string, params: Record<string, unknown>): Promise<unknown> => {
      const id = nextId++
      return new Promise(resolve => {
        pending.set(id, resolve)
        write(codexRequestLine(id, method, params))
      })
    }
    child.once('error', fail)
    child.once('exit', fail)
    child.stderr?.resume()
    child.stdout?.setEncoding('utf8').on('data', (data: string) => {
      for (const line of lines.push(data)) {
        let message: Record<string, unknown> | undefined
        try { message = asObject(JSON.parse(line)) } catch { continue }
        if (!message) continue
        const { id, method } = message
        if (typeof method === 'string' && (typeof id === 'number' || typeof id === 'string')) {
          write(codexServerDeclineLine(id, method))
          fail()
          continue
        }
        if (typeof id === 'number') {
          const resolve = pending.get(id)
          pending.delete(id)
          resolve?.(message.result)
          continue
        }
        const params = asObject(message.params)
        if (!forkId || params?.threadId !== forkId) continue
        const item = asObject(params.item)
        if (method === 'item/completed' && item?.type === 'agentMessage' && item.phase !== 'commentary' && typeof item.text === 'string') {
          if (item.text.length > maxAnswer) fail()
          else answer = item.text
        }
        if (method === 'turn/completed') {
          finishedTurn = asObject(params.turn)
          checkTurn()
        }
      }
    })
    stop.signal.addEventListener('abort', abort, { once: true })

    const start = async () => {
      const [hello, ready] = codexInitializeLines(1, version)
      const welcome = new Promise<unknown>(resolve => { pending.set(1, resolve) })
      write(hello!)
      if (!asObject(await welcome) || stop.signal.aborted) return fail()
      write(ready!)
      const source = asObject(asObject(await request('thread/read', { threadId: req.threadId, includeTurns: false }))?.thread)
      if (source?.id !== req.threadId || typeof source.modelProvider !== 'string' || stop.signal.aborted) return fail()
      // Use only the server names from the effective config. Never log or retain that response.
      const config = asObject(asObject(await request('config/read', { cwd, includeLayers: false }))?.config)
      const overrides = config && sideConfig(config)
      if (!overrides || stop.signal.aborted) return fail()
      const fork = asObject(await request('thread/fork', {
        threadId: req.threadId, cwd, ephemeral: true, excludeTurns: true,
        model: req.model, modelProvider: source.modelProvider, sandbox: 'read-only', approvalPolicy: 'never',
        config: overrides,
      }))
      const thread = asObject(fork?.thread)
      if (!isValidVendorSessionId(thread?.id) || thread.id === req.threadId || thread.ephemeral !== true ||
          thread.path != null || fork?.model !== req.model || fork.modelProvider !== source.modelProvider ||
          fork.approvalPolicy !== 'never' || asObject(fork.sandbox)?.type !== 'readOnly' || stop.signal.aborted) return fail()
      forkId = thread.id
      const question = 'Answer only the following side question using the conversation as context. Do not continue the main task or use tools.\n\n' + req.question.trim()
      const turn = asObject(asObject(await request('turn/start', {
        threadId: forkId, input: codexUserInput(question, []),
        sandboxPolicy: { type: 'readOnly' }, approvalPolicy: 'never',
      }))?.turn)
      if (typeof turn?.id !== 'string') return fail()
      turnId = turn.id
      checkTurn()
    }
    void start().catch(fail)

    try {
      return await done
    } finally {
      pending.clear()
      if (forkId) write(codexRequestLine(nextId++, 'thread/unsubscribe', { threadId: forkId }))
      child.stdin?.end()
      // EOF lets Codex discard the ephemeral thread. Bound the wait even if the CLI is stuck.
      await delay(500, undefined, { ref: false })
      if (child.exitCode === null && child.signalCode === null) killTree(child)
    }
  } catch {
    return { ok: false, error: 'failed' }
  } finally {
    clearTimeout(timeout)
    active.delete(req.sessionId)
  }
}
