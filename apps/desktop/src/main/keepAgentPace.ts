// Keeps the agents of this computer off the slow cores of a Windows processor (see agentPace.ts).

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { powerMonitor } from 'electron'
import { VENDORS } from '@oyakata/core'
import { putProgram } from '../shared/windowsLauncher'
import { AgentPace, paceWith, type SetPace } from './agentPace'
import { onAgentRuns } from './sessionHost'

/** From now on, for each agent as it starts or is taken up. Once, before any is. */
export function keepAgentPace(userData: string): void {
  if (process.platform !== 'win32') return
  // Not in the command's folder: sessions have that one on their PATH.
  const program = join(userData, 'programs', 'oyakata-pace.exe')
  try {
    mkdirSync(join(userData, 'programs'), { recursive: true })
    if (!putProgram(program, join(__dirname, 'oyakata-pace.exe'))) throw new Error('not there')
  } catch (err) {
    // Agents run all the same, at the pace Windows gives them.
    console.warn('The program that sets the pace of agents could not be written:', err)
    return
  }
  // Only those of the agents the app knows. The command of one added in the settings may begin with a
  // program that runs others (`node my-agent.js`), and a build an agent starts would be taken for it.
  const names = new Set(VENDORS.map((vendor) => vendor.command.split(' ')[0] ?? '').filter((name) => /^[\w.-]+$/.test(name)))
  const pace = new AgentPace(noted(paceWith(program, [...names], process.env.OYAKATA_AGENT_PACE === 'usual' ? 'usual' : 'look')))
  onAgentRuns((pid, runs) => (runs ? pace.started(pid) : pace.ended(pid)))
  pace.power(powerMonitor.isOnBatteryPower())
  powerMonitor.on('on-battery', () => pace.power(true))
  powerMonitor.on('on-ac', () => pace.power(false))
  powerMonitor.on('resume', () => pace.lookAtAll())
}

/** In automated tests, the process IDs asked for are kept for them to read. */
function noted(set: SetPace): SetPace {
  if (process.env.OYAKATA_HIDDEN !== '1') return set
  const asked: number[] = ((globalThis as { oyakataTestPaced?: number[] }).oyakataTestPaced = [])
  return (agents) => {
    asked.push(...agents.map(({ pid }) => pid))
    return set(agents)
  }
}
