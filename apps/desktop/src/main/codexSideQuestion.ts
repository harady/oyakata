import { codexInitializeLines, codexRequestLine, codexServerDeclineLine, codexUserInput, isValidVendorSessionId, JsonLineSplitter } from '@oyakata/core'
import type { StartPiped } from '../shared/pipedProgram'
import { sideCopy, type SideCopy } from './sideChats'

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

/**
 * A temporary copy of a Codex conversation, read only and without tools, on a server of its own that has
 * no link to the session host or the main chat's status and event handlers.
 */
export function openCodexSideCopy(
  { threadId, model }: { threadId: string; model: string },
  { cwd, start: startProgram, version }: { cwd: string; start: StartPiped; version: string },
): SideCopy {
  return sideCopy((on) => {
    const lines = new JsonLineSplitter()
    let nextId = 2
    let forkId: string | undefined
    let turnId: string | undefined
    let answer = ''
    let finishedTurn: Record<string, unknown> | undefined
    let closed = false
    const pending = new Map<number, (value: unknown) => void>()
    const write = (line: string) => program.write(line + '\n')
    const checkTurn = () => {
      if (turnId === undefined || finishedTurn?.id !== turnId) return
      const completed = finishedTurn.status === 'completed'
      turnId = finishedTurn = undefined
      if (completed) on.answered(answer)
      else on.failed()
    }
    const request = (method: string, params: Record<string, unknown>): Promise<unknown> => {
      const id = nextId++
      return new Promise(resolve => {
        pending.set(id, resolve)
        write(codexRequestLine(id, method, params))
      })
    }
    const program = startProgram(['app-server'], { ended: () => on.failed(), output: (data) => {
      for (const line of lines.push(data)) {
        let message: Record<string, unknown> | undefined
        try { message = asObject(JSON.parse(line)) } catch { continue }
        if (!message) continue
        const { id, method } = message
        if (typeof method === 'string' && (typeof id === 'number' || typeof id === 'string')) {
          write(codexServerDeclineLine(id, method))
          on.failed()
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
        if (method === 'item/completed' && item?.type === 'agentMessage' && item.phase !== 'commentary' && typeof item.text === 'string') answer = item.text
        if (method === 'turn/completed') {
          finishedTurn = asObject(params.turn)
          checkTurn()
        }
      }
    } })

    /** The copy, once it is there and is what was asked for. */
    const fork = async (): Promise<string | undefined> => {
      const [hello, ready] = codexInitializeLines(1, version)
      const welcome = new Promise<unknown>(resolve => { pending.set(1, resolve) })
      write(hello!)
      if (!asObject(await welcome) || closed) return
      write(ready!)
      const source = asObject(asObject(await request('thread/read', { threadId, includeTurns: false }))?.thread)
      if (source?.id !== threadId || typeof source.modelProvider !== 'string' || closed) return
      // Use only the server names from the effective config. Never log or retain that response.
      const config = asObject(asObject(await request('config/read', { cwd, includeLayers: false }))?.config)
      const overrides = config && sideConfig(config)
      if (!overrides || closed) return
      const made = asObject(await request('thread/fork', {
        threadId, cwd, ephemeral: true, excludeTurns: true,
        model, modelProvider: source.modelProvider, sandbox: 'read-only', approvalPolicy: 'never',
        config: overrides,
      }))
      const thread = asObject(made?.thread)
      if (!isValidVendorSessionId(thread?.id) || thread.id === threadId || thread.ephemeral !== true ||
          thread.path != null || made?.model !== model || made.modelProvider !== source.modelProvider ||
          made.approvalPolicy !== 'never' || asObject(made.sandbox)?.type !== 'readOnly') return
      return thread.id
    }
    const forked = fork()
    const ask = async (question: string) => {
      forkId = await forked
      if (closed) return
      if (!forkId) return on.failed()
      answer = ''
      turnId = finishedTurn = undefined
      const turn = asObject(asObject(await request('turn/start', {
        threadId: forkId,
        input: codexUserInput(`Answer only the following side question using the conversation as context. Do not continue the main task or use tools.\n\n${question}`, []),
        sandboxPolicy: { type: 'readOnly' }, approvalPolicy: 'never',
      }))?.turn)
      if (typeof turn?.id !== 'string') return on.failed()
      turnId = turn.id
      checkTurn()
    }
    return {
      ask: (question) => void ask(question).catch(() => on.failed()),
      close: () => {
        closed = true
        pending.clear()
        if (forkId) write(codexRequestLine(nextId++, 'thread/unsubscribe', { threadId: forkId }))
        program.end()
        // The end of its input lets Codex discard the ephemeral thread. Bound the wait even if the CLI is stuck.
        setTimeout(() => program.stop(), 500).unref()
      },
    }
  })
}
