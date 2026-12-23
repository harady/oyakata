// A side question to an Antigravity chat (`/btw`): answered in a copy of its conversation, by a
// process of its own, so the chat neither waits nor shows it.
//
// The process copies the session (`session/fork`), puts the copy in plan mode so nothing is
// changed, asks, and ends. It is not part of the session host and tells no status. What the agent
// asks permission for is refused. The agent keeps the copy among its conversations.

import { acpCancelLine, acpDeclineLine, acpForkSessionLine, acpInitializeLine, acpPromptLine, acpSetModeLine, isValidVendorSessionId, JsonLineSplitter, parseAcpLine } from '@oyakata/core'
import type { CodexSideReply } from '../shared/api'
import { killTree } from '../shared/childEnd'
import { spawnHidden } from '../shared/hiddenChild'
import { startAsSession } from '../shared/sessionPriority'
import { pipeCommand } from './pipeCommand'

const TIMEOUT_MS = 120_000
const MAX_ANSWER = 64 * 1024
const active = new Map<string, { id: string; stop: AbortController }>()

export function cancelAcpSideQuestion(sessionId: string, id?: string): void {
  const question = active.get(sessionId)
  if (question && (id === undefined || id === question.id)) question.stop.abort()
}

export async function askAcpSideQuestion(
  req: { id: string; sessionId: string; conversationId: string; question: string },
  { cwd, command, args: agentArgs, env, version }: { cwd: string; command: string; args: readonly string[]; env: NodeJS.ProcessEnv; version: string },
): Promise<CodexSideReply> {
  if (!isValidVendorSessionId(req.conversationId) || !req.question.trim() || req.question.length > 8000) return { ok: false, error: 'not-ready' }
  if (active.has(req.sessionId)) return { ok: false, error: 'busy' }
  const stop = new AbortController()
  active.set(req.sessionId, { id: req.id, stop })
  const timeout = setTimeout(() => stop.abort(), TIMEOUT_MS)
  try {
    const { file, args } = pipeCommand(command, env, { args: agentArgs, cwd })
    const child = startAsSession(() => spawnHidden(file, args, { cwd, env }))
    const lines = new JsonLineSplitter()
    const pending = new Map<number | string, (result: unknown, error?: string) => void>()
    let nextId = 1
    let copy: string | undefined
    let asking = false
    let answer = ''
    let finish!: (result: CodexSideReply) => void
    const done = new Promise<CodexSideReply>((resolve) => { finish = resolve })
    const fail = () => finish({ ok: false, error: 'failed' })
    const abort = () => {
      if (copy) child.stdin?.write(acpCancelLine(copy) + '\n')
      finish({ ok: false, error: 'stopped' })
    }
    const request = (line: (id: number) => string, then: (result: unknown) => void) => {
      const id = nextId++
      pending.set(id, (result, error) => (error === undefined ? then(result) : fail()))
      child.stdin?.write(line(id) + '\n')
    }
    child.once('error', fail)
    child.once('exit', fail)
    child.stderr?.resume()
    child.stdout?.setEncoding('utf8').on('data', (data: string) => {
      for (const line of lines.push(data)) {
        for (const event of parseAcpLine(line)) {
          if (event.kind === 'response') {
            const then = pending.get(event.id)
            pending.delete(event.id)
            then?.(event.result, event.error)
          } else if (event.kind === 'update' && asking && event.update.type === 'chunk' && event.update.role === 'agent') {
            answer += event.update.text ?? ''
            if (answer.length > MAX_ANSWER) fail()
          } else if (event.kind === 'permission') {
            child.stdin?.write(JSON.stringify({ jsonrpc: '2.0', id: event.rpcId, result: { outcome: { outcome: 'cancelled' } } }) + '\n')
          } else if (event.kind === 'unsupported-request') {
            child.stdin?.write(acpDeclineLine(event.rpcId, event.method) + '\n')
          }
        }
      }
    })
    stop.signal.addEventListener('abort', abort, { once: true })

    request((id) => acpInitializeLine(id, version), () => {
      request((id) => acpForkSessionLine(id, req.conversationId, cwd), (result) => {
        const forked = (result as { sessionId?: unknown } | undefined)?.sessionId
        if (typeof forked !== 'string' || forked === req.conversationId) return fail()
        copy = forked
        // Plan mode, so the answer changes nothing; without it the question is not asked.
        request((id) => acpSetModeLine(id, forked, 'plan'), () => {
          asking = true
          request((id) => acpPromptLine(id, forked, `Answer only the following side question using the conversation as context. Do not continue the main task or use tools.\n\n${req.question.trim()}`), () => {
            finish(answer.trim() ? { ok: true, answer: answer.trim() } : { ok: false, error: 'failed' })
          })
        })
      })
    })

    try {
      return await done
    } finally {
      pending.clear()
      child.stdin?.end()
      if (child.exitCode === null && child.signalCode === null) killTree(child)
    }
  } catch {
    return { ok: false, error: 'failed' }
  } finally {
    clearTimeout(timeout)
    active.delete(req.sessionId)
  }
}
