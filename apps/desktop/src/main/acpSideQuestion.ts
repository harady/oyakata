// The side chat of an Antigravity chat (`/btw`): answered in a copy of its conversation, by a
// process of its own, so the chat neither waits nor shows it.
//
// The process copies the session (`session/fork`), puts the copy in plan mode so nothing is
// changed, and asks one question after another. It is not part of the session host and tells no status. What the agent
// asks permission for is refused. The agent keeps the copy among its conversations.

import { acpCancelLine, acpDeclineLine, acpForkSessionLine, acpInitializeLine, acpPromptLine, acpSetModeLine, JsonLineSplitter, parseAcpLine } from '@oyakata/core'
import type { StartPiped } from '../shared/pipedProgram'
import { sideCopy, type SideCopy } from './sideChats'

export function openAcpSideCopy(
  conversationId: string,
  { cwd, start, args, version }: { cwd: string; start: StartPiped; args: readonly string[]; version: string },
): SideCopy {
  return sideCopy((on) => {
    const lines = new JsonLineSplitter()
    const pending = new Map<number | string, (result: unknown, error?: string) => void>()
    let nextId = 1
    let copy: string | undefined
    let asking = false
    let answer = ''
    /** Asked before the copy is there. */
    let waiting: (() => void) | undefined
    const request = (line: (id: number) => string, then: (result: unknown) => void) => {
      const id = nextId++
      pending.set(id, (result, error) => (error === undefined ? then(result) : on.failed()))
      program.write(line(id) + '\n')
    }
    const program = start(args, { ended: () => on.failed(), output: (data) => {
      for (const line of lines.push(data)) {
        for (const event of parseAcpLine(line)) {
          if (event.kind === 'response') {
            const then = pending.get(event.id)
            pending.delete(event.id)
            then?.(event.result, event.error)
          } else if (event.kind === 'update' && asking && event.update.type === 'chunk' && event.update.role === 'agent') {
            answer += event.update.text ?? ''
          } else if (event.kind === 'permission') {
            program.write(JSON.stringify({ jsonrpc: '2.0', id: event.rpcId, result: { outcome: { outcome: 'cancelled' } } }) + '\n')
          } else if (event.kind === 'unsupported-request') {
            program.write(acpDeclineLine(event.rpcId, event.method) + '\n')
          }
        }
      }
    } })
    request((id) => acpInitializeLine(id, version), () => {
      request((id) => acpForkSessionLine(id, conversationId, cwd), (result) => {
        const forked = (result as { sessionId?: unknown } | undefined)?.sessionId
        if (typeof forked !== 'string' || forked === conversationId) return on.failed()
        // Plan mode, so the answer changes nothing; without it the question is not asked.
        request((id) => acpSetModeLine(id, forked, 'plan'), () => {
          copy = forked
          waiting?.()
        })
      })
    })
    const ask = (question: string) => {
      const to = copy
      if (!to) return void (waiting = () => ask(question))
      asking = true
      answer = ''
      request((id) => acpPromptLine(id, to, `Answer only the following side question using the conversation as context. Do not continue the main task or use tools.\n\n${question}`), () => {
        asking = false
        on.answered(answer)
      })
    }
    return {
      ask,
      close: () => {
        if (copy && asking) program.write(acpCancelLine(copy) + '\n')
        pending.clear()
        program.end()
        program.stop()
      },
    }
  })
}
