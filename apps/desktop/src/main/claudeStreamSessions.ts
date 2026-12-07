// Claude Code sessions run in its stream mode (`claude -p`, see claudeStream.ts in core), as the
// app's main process sees them.
//
// Such a session's process is a pipe in the session host. The conversation still comes from the
// file Claude Code writes, and its status from the hooks; what its output adds is read here:
//
//   - the reply as it is written, the end of a turn and usage limits go to the page as they come
//     (`stream:event`);
//   - what it asks the user (a question, a plan, a tool to use) becomes one of the
//     chat's approvals, and the user's answer goes back to it as a line.
//
// What the user sends is written to it as lines: a message (with its images), an interrupt.

import { randomBytes } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { extname } from 'node:path'
import {
  JsonLineSplitter,
  chatInput,
  claudeContextUsageLine,
  claudeDenyLine,
  claudeInterruptLine,
  claudeStreamAnswerLine,
  claudeStreamApproval,
  claudeStreamLiveChangeLines,
  claudeStreamStatusLine,
  claudeUserMessageLine,
  parseClaudeStreamLine,
  type ChatAttachment,
  type ClaudeStreamEvent,
  type ClaudeStreamStatus,
} from '@oyakata/core'
import { holdStreamApproval, releaseSession } from './approvals'
import { ClaudeTasks } from './claudeTasks'
import type { Terminal } from './sessionHost'

interface StreamSession {
  p: Terminal
  lines: JsonLineSplitter
  /** What it has said of its model and context, for what a status line would say. */
  status: ClaudeStreamStatus
  /** The model it was last asked about its context for. */
  contextAskedFor?: string
  tasks: ClaudeTasks
}

const sessions = new Map<string, StreamSession>()

/** Events the page follows: the reply being written, the end of a turn, what the agent runs with, limits. */
const PAGE_EVENTS = new Set<ClaudeStreamEvent['kind']>(['init', 'message-start', 'text-delta', 'turn-end', 'rate-limit', 'sign-in-failed', 'prompt-suggestion'])

/** Largest image sent with a message; a larger one is left out rather than slow the session. */
const IMAGE_LIMIT = 10 * 1024 * 1024
const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }

export function isStreamSession(sessionId: string): boolean {
  return sessions.has(sessionId)
}

/**
 * A stream-mode session's process started, or was taken up: returns what to do with what it
 * prints. `page` sends to the window.
 */
export function streamStarted(
  sessionId: string,
  p: Terminal,
  page: (channel: string, ...args: unknown[]) => void,
  /** Takes what a status line would have passed in (the stream mode runs none): the model, the context, the limits. */
  statusLine: (payload: Record<string, unknown>) => void,
  vendorSessionId?: string,
): (data: string, tasksOnly?: boolean) => void {
  sessions.get(sessionId)?.tasks.end()
  const tasks = new ClaudeTasks((line) => p.write(line), (list) => page('stream:tasks', sessionId, list))
  tasks.setVendorSession(vendorSessionId)
  const s: StreamSession = { p, lines: new JsonLineSplitter(), status: {}, tasks }
  sessions.set(sessionId, s)
  return (data, tasksOnly) => {
    if (sessions.get(sessionId) !== s) return
    let tasksChanged = false
    for (const line of s.lines.push(data)) {
      for (const event of parseClaudeStreamLine(line)) {
        switch (event.kind) {
          case 'init':
            tasks.setVendorSession(event.sessionId)
            break
          case 'task-started':
          case 'task-progress':
          case 'task-ended':
          case 'task-agent-text':
          case 'task-shell-file':
            if (tasks.accept(event)) tasksChanged = true
            continue
          case 'control-response':
            if (!tasksOnly) tasks.response(event.requestId, event.ok)
            break
        }
        if (tasksOnly) continue
        if (PAGE_EVENTS.has(event.kind)) page('stream:event', sessionId, event)
        const told = claudeStreamStatusLine(s.status, event)
        s.status = told.status
        if (told.payload) statusLine(told.payload)
        // The turn ended (or was stopped): what it asked and was not answered goes with it.
        if (event.kind === 'turn-end') releaseSession(sessionId)
        // The window it compacts at goes with the model, so it is asked once for each.
        if (event.kind === 'turn-end' && s.status.repliedModel && s.contextAskedFor !== s.status.repliedModel) {
          s.contextAskedFor = s.status.repliedModel
          p.write(claudeContextUsageLine(`context-${randomBytes(6).toString('hex')}`) + '\n')
        }
        if (event.kind === 'question' || event.kind === 'plan' || event.kind === 'permission') {
          const request = claudeStreamApproval(`stream-${randomBytes(8).toString('hex')}`, sessionId, event)
          if (!request) {
            p.write(claudeDenyLine(event.requestId, 'Oyakata could not show this.') + '\n')
            continue
          }
          holdStreamApproval(request, (answer) => {
            if (sessions.get(sessionId) === s) p.write(claudeStreamAnswerLine(event, request, answer) + '\n')
          })
        }
      }
    }
    if (tasksChanged) page('stream:tasks', sessionId, tasks.list())
  }
}

/** Its process ended. What it asked is let go of. */
export function streamEnded(sessionId: string, p: Terminal): void {
  const s = sessions.get(sessionId)
  if (s?.p !== p) return
  sessions.delete(sessionId)
  s.tasks.end()
  releaseSession(sessionId)
}

export function streamTasks(sessionId: string) {
  return sessions.get(sessionId)?.tasks.list() ?? []
}

export function streamTaskOutput(sessionId: string, id: string) {
  return sessions.get(sessionId)?.tasks.shellOutput(id) ?? null
}

export function streamStopTask(sessionId: string, id: string) {
  return sessions.get(sessionId)?.tasks.stop(id) ?? false
}

/** An image attached to a message, as a data URL; null when it cannot be read or is too large. */
function imageData(path: string): string | null {
  const type = IMAGE_TYPES[extname(path).toLowerCase()]
  if (!type) return null
  try {
    if (statSync(path).size > IMAGE_LIMIT) return null
    return `data:${type};base64,${readFileSync(path).toString('base64')}`
  } catch {
    return null
  }
}

/**
 * Sends a message from the chat. Images go with it; other files are named at its top for the
 * agent to read, as when they are dropped into a terminal. False when the session does not run.
 */
export function streamSend(sessionId: string, text: string, attachments: readonly ChatAttachment[]): boolean {
  const s = sessions.get(sessionId)
  if (!s) return false
  const images = attachments.filter((a) => a.image).map((a) => imageData(a.path))
  // An image that could not be read is named instead, so the agent can still try to open it.
  const named = attachments.filter((a, i) => !a.image || images[i] === null).map((a) => a.path)
  const body = chatInput([...named, text].filter((x) => x.trim()).join('\n')) ?? ''
  const shown = images.filter((x): x is string => x !== null)
  if (!body && !shown.length) return false
  s.p.write(claudeUserMessageLine(body, shown) + '\n')
  return true
}

/** Changes its model or permission mode as it runs (see claudeStreamLiveChange). False when it does not run. */
export function streamSetOptions(sessionId: string, change: { model?: string | null; permission?: string }): boolean {
  const s = sessions.get(sessionId)
  if (!s) return false
  for (const line of claudeStreamLiveChangeLines(change, () => `options-${randomBytes(6).toString('hex')}`)) s.p.write(line + '\n')
  return true
}

/** Stops the current turn, as Esc does in a terminal. */
export function streamInterrupt(sessionId: string): boolean {
  const s = sessions.get(sessionId)
  if (!s) return false
  s.p.write(claudeInterruptLine(`interrupt-${randomBytes(6).toString('hex')}`) + '\n')
  return true
}
