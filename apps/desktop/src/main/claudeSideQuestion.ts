import { setTimeout as delay } from 'node:timers/promises'
import { claudeSideAnswer, claudeSideQuestionArgs, isValidVendorSessionId } from '@oyakata/core'
import type { ClaudeSideQuestion, CodexSideReply } from '../shared/api'
import { killTree } from '../shared/childEnd'
import { spawnHidden } from '../shared/hiddenChild'
import { startAsSession } from '../shared/sessionPriority'
import { pipeCommand } from './pipeCommand'

const timeoutMs = 120_000
const maxOutput = 512 * 1024
const active = new Map<string, { id: string; stop: AbortController }>()

export function cancelClaudeSideQuestion(sessionId: string, id?: string): void {
  const question = active.get(sessionId)
  if (question && (id === undefined || id === question.id)) question.stop.abort()
}

/**
 * Answers a side question in a copy of the conversation that has no tools and is never saved: the
 * main conversation, its files and its status do not change.
 */
export async function askClaudeSideQuestion(
  req: ClaudeSideQuestion,
  { cwd, command, env }: { cwd: string; command: string; env: NodeJS.ProcessEnv },
): Promise<CodexSideReply> {
  if (!isValidVendorSessionId(req.conversationId) || !req.question.trim() || req.question.length > 8000) return { ok: false, error: 'not-ready' }
  if (active.has(req.sessionId)) return { ok: false, error: 'busy' }
  const stop = new AbortController()
  active.set(req.sessionId, { id: req.id, stop })
  const timeout = setTimeout(() => stop.abort(), timeoutMs)
  try {
    const { file, args } = pipeCommand(command || 'claude', env, { args: claudeSideQuestionArgs(req.conversationId, req.model), cwd })
    // As a session's agent is: below normal priority unless turned off (see sessionPriority.ts).
    const child = startAsSession(() => spawnHidden(file, args, { cwd, env }))
    let output = ''
    let tooLong = false
    const done = new Promise<CodexSideReply>((resolve) => {
      child.once('error', () => resolve({ ok: false, error: 'failed' }))
      child.once('exit', (code) => resolve(code === 0 && !tooLong ? claudeSideAnswer(output) : { ok: false, error: 'failed' }))
      stop.signal.addEventListener('abort', () => resolve({ ok: false, error: 'stopped' }), { once: true })
    })
    child.stderr?.resume()
    child.stdout?.setEncoding('utf8').on('data', (data: string) => {
      if (output.length + data.length > maxOutput) tooLong = true
      else output += data
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end('Answer only the following side question using the conversation so far as context. Do not continue the main task.\n\n' + req.question.trim())
    try {
      return await done
    } finally {
      await delay(200, undefined, { ref: false })
      if (child.exitCode === null && child.signalCode === null) killTree(child)
    }
  } catch {
    return { ok: false, error: 'failed' }
  } finally {
    clearTimeout(timeout)
    active.delete(req.sessionId)
  }
}
