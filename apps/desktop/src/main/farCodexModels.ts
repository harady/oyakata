// The models Codex on another machine offers, as it lists them itself: `codex debug models` there, as
// here (see codexCommandModels in agentCheck.ts). Asked only for a menu or page that shows them, and
// only of a machine that is connected: nothing connects to one for it.

import type { ModelChoice } from '@oyakata/core'
import { parseCodexModelsCache } from '@oyakata/core'
import { runToEnd } from './codexMcp'
import { machineName } from './farConversations'
import { keptAnswers } from './keptAnswers'
import { machineEnv, machineSide, machineSystem } from './machineReady'
import type { Machine } from './machineStart'

const ASK_MS = 30_000
/** How old a list may be, and how soon one that could not be had is asked for again. */
const LIST_OLD_MS = 15 * 60_000
const NONE_OLD_MS = 60_000
/** How long a menu waits for the list before it is told to ask again. */
const WAIT_MS = 300

const lists = keptAnswers<ModelChoice[]>()

/** `renewing`: the list is on its way. Run in the home folder there: a session's own may not be trusted yet. */
export async function codexModelsThere(machine: Machine, command: string, force = false): Promise<{ models: ModelChoice[]; renewing?: true }> {
  const env = await machineEnv(machine).catch(() => null)
  const home = machineSystem(machine) === 'win32' ? env?.USERPROFILE : env?.HOME
  const start = home ? await machineSide(machine, command, home) : null
  if (!start) return { models: [] }
  const key = `${machineName(machine)}\n${command}`
  const ask = async (): Promise<ModelChoice[]> => parseCodexModelsCache((await runToEnd(start, ['debug', 'models'], ASK_MS)) ?? '')
  if (force) lists.delete(key)
  const kept = lists.get(key)
  if (!kept) lists.set(key, ask().catch(() => []))
  const list = lists.get(key)!
  const soon = await Promise.race([list, new Promise<null>((resolve) => setTimeout(() => resolve(null), WAIT_MS).unref())])
  if (!soon) return { models: [], renewing: true }
  const again = !!kept && lists.renew(key, soon.length ? LIST_OLD_MS : NONE_OLD_MS, ask, (fresh) => fresh.length > 0)
  return { models: soon, ...(again ? { renewing: true as const } : {}) }
}
