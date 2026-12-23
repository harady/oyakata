// The chat worker on another machine: a conversation held there is read where its file is, by the
// same worker as here (chatWorker.ts), started there by the helper sent with the host (its `chat`
// job in src/host/far.ts). What the worker is asked and what it passes on go over the connection
// that started it, one line each; chatWatch.ts speaks to both alike.

import { farImageHead } from './chatImages'
import { machineName, type Machine } from './farConversations'
import type { FarProgram, FarReady, StartFar } from './farParts'
import type { ChatWorkerMessage, ChatWorkerRequest } from './chatWorker'
import { eachLine, FAR_ANSWER, FAR_CHAT_HOMES, type FarChatJob } from '../shared/farJobs'

/** A chat worker, here or on another machine. */
export interface ChatLink {
  post(request: ChatWorkerRequest): void
  /** Ends it, with nothing said about it. */
  stop(): void
}

export interface ChatLinkEvents {
  message(m: ChatWorkerMessage): void
  /** It ended by itself, or was cut off. */
  stopped(why: string): void
}

/**
 * Starts the worker on a machine made ready (see prepareFar). `env`: that of the person's programs
 * there (see farEnv), which may say that an agent keeps its files elsewhere.
 */
export function startFarChat(start: StartFar, far: Pick<FarReady, 'helper' | 'data'>, machine: Machine, env: Record<string, string> = {}): FarProgram {
  const homes = Object.fromEntries(FAR_CHAT_HOMES.flatMap((name) => (env[name] ? [[name, env[name]]] : [])))
  const program = start([...far.helper, 'chat'])
  program.input.on('error', () => {})
  program.input.write(`${JSON.stringify({ images: `${far.data}/chat-images`, machine: machineName(machine), homes } satisfies FarChatJob)}\n`)
  return program
}

/** Reads what the worker on `machine` said: of its images, only those it holds itself, or that hold their own data. */
function messageOf(line: string, machine: Machine): ChatWorkerMessage {
  const own = farImageHead(machineName(machine))
  return JSON.parse(line, (key, value: unknown) => (key === 'images' && Array.isArray(value) ? value.filter((url) => typeof url === 'string' && (url.startsWith(own) || url.startsWith('data:image/'))) : value)) as ChatWorkerMessage
}

/** Speaks to the worker started on `machine` as to the one here. */
export function farChatLink(program: FarProgram, machine: Machine, on: ChatLinkEvents): ChatLink {
  let over = false
  let wrong = ''
  const stopped = (why: string): void => {
    if (over) return
    over = true
    program.stop()
    on.stopped(why)
  }
  const read = eachLine((text) => {
    // A sign-in script may print words of its own first.
    if (!over && text.startsWith(FAR_ANSWER)) on.message(messageOf(text.slice(FAR_ANSWER.length), machine))
  })
  program.output.on('data', (chunk: Buffer) => {
    try {
      read(chunk)
    } catch (err) {
      stopped(err instanceof Error ? err.message : String(err))
    }
  })
  program.errors.setEncoding('utf8').on('data', (text: string) => (wrong = (wrong + text).slice(-1000)))
  // For the log: the helper's own words only, as what `ssh` says names the person's machine.
  void program.ended.then(({ code }) => stopped(/^oyakata: (.*)$/m.exec(wrong)?.[1] ?? `exit code ${code}`))
  return {
    post: (request) => void (over || program.input.write(`${JSON.stringify(request)}\n`)),
    stop: () => {
      over = true
      program.stop()
    },
  }
}
