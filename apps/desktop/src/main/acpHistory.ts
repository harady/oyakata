// Past conversations of an agent that keeps them itself and says so over ACP (`session/list`): its
// program is started for the list and ended again. Nothing of its own files is read. Only the History
// tab has it started (and only an agent a session was started with here); the rest of the app shows
// what was last answered.

import { homedir } from 'node:os'
import { app } from 'electron'
import { acpAgentArgs, acpCommandLine, acpInitializeLine, acpListedSessions, acpListSessionsLine, acpListsSessions, agentShown, ASKED_HISTORY_VENDORS, isSessionConversationId, JsonLineSplitter, parseAcpLine, parseState, vendorCommand, vendorEnv, type PastConversation } from '@oyakata/core'
import { spawnHidden } from '../shared/hiddenChild'
import { startAsSession } from '../shared/sessionPriority'
import { agentWasStarted } from './agentsStarted'
import { appState } from './appState'
import { pipeCommand } from './pipeCommand'

type Vendor = (typeof ASKED_HISTORY_VENDORS)[number]

/** A list asked this recently is given again, unless a fresh one is asked for. */
const FRESH_MS = 60_000
const TIMEOUT_MS = 30_000
const MAX_PAGES = 10

const kept = new Map<Vendor, { at: number; list: PastConversation[] }>()
const asking = new Map<Vendor, Promise<boolean>>()

async function ask(vendor: Vendor): Promise<PastConversation[]> {
  const settings = parseState(appState())?.settings
  if (!agentShown(settings, vendor) || !agentWasStarted(vendor) || !acpAgentArgs(vendor)) return []
  const run = agentHere(settings, vendor, null)
  const line = acpCommandLine(vendor, run.command)
  if (!line) return []
  try {
    const env = { ...run.env, ...line.env, ...vendorEnv(settings, vendor, null) }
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

/** Asks `vendor` for its conversations, unless it just was; whether the answer differs from the last. */
function refresh(vendor: Vendor, fresh: boolean): Promise<boolean> {
  const last = kept.get(vendor)
  if (!fresh && last && Date.now() - last.at < FRESH_MS) return Promise.resolve(false)
  let one = asking.get(vendor)
  if (!one) {
    one = ask(vendor).then((list) => {
      kept.set(vendor, { at: Date.now(), list })
      asking.delete(vendor)
      return JSON.stringify(list) !== JSON.stringify(last?.list ?? [])
    })
    asking.set(vendor, one)
  }
  return one
}

const chosen = (vendors: unknown) => ASKED_HISTORY_VENDORS.filter((vendor) => !Array.isArray(vendors) || vendors.includes(vendor))

/** What the agents last answered; none is started for this. */
export const keptConversations = (vendors: unknown): PastConversation[] => chosen(vendors).flatMap((vendor) => kept.get(vendor)?.list ?? [])

/** Asks the agents, one at a time; whether any answered with something new. */
export async function askAgentConversations(vendors: unknown, fresh: unknown): Promise<boolean> {
  let changed = false
  for (const vendor of chosen(vendors)) changed = (await refresh(vendor, fresh === true)) || changed
  return changed
}
