// Past conversations of an agent that keeps them itself and says so over ACP (`session/list`): its
// program is started for the list and ended again. Nothing of its own files is read.

import { homedir } from 'node:os'
import { app } from 'electron'
import { acpAgentArgs, acpCommandLine, acpInitializeLine, acpListedSessions, acpListSessionsLine, acpListsSessions, agentShown, ASKED_HISTORY_VENDORS, isSessionConversationId, JsonLineSplitter, parseAcpLine, parseState, vendorCommand, vendorEnv, type PastConversation } from '@oyakata/core'
import { spawnHidden } from '../shared/hiddenChild'
import { startAsSession } from '../shared/sessionPriority'
import { appState } from './appState'
import { pipeCommand } from './pipeCommand'

type Vendor = (typeof ASKED_HISTORY_VENDORS)[number]

/** A list asked this recently is given again, unless a fresh one is asked for. */
const FRESH_MS = 60_000
/** History does not wait longer for an agent to answer: its conversations are there at the next look. */
const WAIT_MS = 4_000
const TIMEOUT_MS = 30_000
const MAX_PAGES = 10

const kept = new Map<Vendor, { at: number; list: PastConversation[] }>()
const asking = new Map<Vendor, Promise<PastConversation[]>>()

async function ask(vendor: Vendor): Promise<PastConversation[]> {
  const settings = parseState(appState())?.settings
  if (!agentShown(settings, vendor) || !acpAgentArgs(vendor)) return []
  const line = acpCommandLine(vendor, vendorCommand(settings, vendor))
  if (!line) return []
  try {
    const env = { ...process.env, ...line.env, ...vendorEnv(settings, vendor, undefined) }
    const { file, args } = pipeCommand(line.command, env)
    const child = startAsSession(() => spawnHidden(file, [...args, ...line.args], { cwd: homedir(), env }))
    const lines = new JsonLineSplitter()
    const found: PastConversation[] = []
    let timeout: NodeJS.Timeout | undefined
    try {
      return await new Promise<PastConversation[]>((resolve) => {
        const end = () => resolve(found)
        let id = 1
        let pages = 0
        timeout = setTimeout(end, TIMEOUT_MS)
        child.once('error', end)
        child.once('exit', end)
        child.stdin?.on('error', end)
        child.stderr?.resume()
        child.stdout?.setEncoding('utf8').on('data', (data: string) => {
          for (const text of lines.push(data)) {
            for (const event of parseAcpLine(text)) {
              if (event.kind !== 'response' || event.id !== id) continue
              if (event.error !== undefined) return end()
              if (id === 1) {
                if (!acpListsSessions(event.result)) return end()
                child.stdin?.write(acpListSessionsLine(++id) + '\n')
                continue
              }
              const page = acpListedSessions(event.result)
              for (const s of page.sessions) {
                if (!isSessionConversationId(vendor, s.id)) continue
                found.push({ vendor, id: s.id, file: `acp:${vendor}:${s.id}`, cwd: s.cwd, title: s.title || s.id, firstPrompt: '', createdAt: s.updatedAt, updatedAt: s.updatedAt })
              }
              if (!page.next || ++pages >= MAX_PAGES) return end()
              child.stdin?.write(acpListSessionsLine(++id, page.next) + '\n')
            }
          }
        })
        child.stdin?.write(acpInitializeLine(1, app.getVersion()) + '\n')
      })
    } finally {
      clearTimeout(timeout)
      child.stdin?.end()
      if (child.exitCode === null && child.signalCode === null) child.kill()
    }
  } catch {
    // Not installed, or not a program that can be started: it has no conversations to show.
    return []
  }
}

/** The conversations `vendor` says it keeps. */
async function listed(vendor: Vendor, fresh: boolean): Promise<PastConversation[]> {
  const last = kept.get(vendor)
  if (!fresh && last && Date.now() - last.at < FRESH_MS) return last.list
  let one = asking.get(vendor)
  if (!one) {
    one = ask(vendor).then((list) => {
      kept.set(vendor, { at: Date.now(), list })
      asking.delete(vendor)
      return list
    })
    asking.set(vendor, one)
  }
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<PastConversation[]>((resolve) => { timer = setTimeout(() => resolve(last?.list ?? []), WAIT_MS) })
  return Promise.race([one, late]).finally(() => clearTimeout(timer))
}

export async function askedConversations(vendors: unknown, fresh: boolean): Promise<PastConversation[]> {
  const chosen = ASKED_HISTORY_VENDORS.filter((vendor) => !Array.isArray(vendors) || vendors.includes(vendor))
  return (await Promise.all(chosen.map((vendor) => listed(vendor, fresh)))).flat()
}
