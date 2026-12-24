import { setTimeout as delay } from 'node:timers/promises'
import { claudeSideAnswer, claudeSideQuestionArgs, isValidVendorSessionId } from '@oyakata/core'
import type { ClaudeSideQuestion, CodexSideReply } from '../shared/api'
import type { PipedProgram, StartPiped } from '../shared/pipedProgram'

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
  start: StartPiped,
): Promise<CodexSideReply> {
  if (!isValidVendorSessionId(req.conversationId) || !req.question.trim() || req.question.length > 8000) return { ok: false, error: 'not-ready' }
  if (active.has(req.sessionId)) return { ok: false, error: 'busy' }
  const stop = new AbortController()
  active.set(req.sessionId, { id: req.id, stop })
  const timeout = setTimeout(() => stop.abort(), timeoutMs)
  try {
    let output = ''
    let tooLong = false
    let program!: PipedProgram
    const done = new Promise<CodexSideReply>((resolve) => {
      program = start(claudeSideQuestionArgs(req.conversationId, req.model), {
        output: (data) => {
          if (output.length + data.length > maxOutput) tooLong = true
          else output += data
        },
        ended: (code) => resolve(code === 0 && !tooLong ? claudeSideAnswer(output) : { ok: false, error: 'failed' }),
      })
      stop.signal.addEventListener('abort', () => resolve({ ok: false, error: 'stopped' }), { once: true })
    })
    program.write('Answer only the following side question using the conversation so far as context. Do not continue the main task.\n\n' + req.question.trim())
    program.end()
    try {
      return await done
    } finally {
      await delay(200, undefined, { ref: false })
      program.stop()
    }
  } catch {
    return { ok: false, error: 'failed' }
  } finally {
    clearTimeout(timeout)
    active.delete(req.sessionId)
  }
}
