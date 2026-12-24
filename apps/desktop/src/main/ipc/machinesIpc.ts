// What the New session page asks about other machines: which there are, to connect to one, its
// folders, and whether an agent is there and signed in.

import type { IpcMain } from 'electron'
import { farPortOf, hasLaunchOptions, MACHINE_KINDS, parsePlace, parseState, returnPortOf, usableMachineName, usesAcp, usesCodexAppServer, type AgentReadiness, type ChatAttachment, type Machine, type VendorId } from '@oyakata/core'
import type { FilesThere, MachineConnected, MachineList, MachineProgress, PortHere, ReturnHere } from '../../shared/api'
import { acpTakesPictures } from '../acpSessions'
import { appState } from '../appState'
import { sentAsPicture } from '../attachedPicture'
import { filesThere } from '../farAttachments'
import { machineName } from '../farConversations'
import { machineWord } from '../machineIdentity'
import { FarError } from '../farParts'
import { portHere, type PortThere } from '../farPorts'
import { farAgents, farEnv, farFolders, farPort, putFarFile } from '../farSession'
import { machineParts, machineSystem, partsReady, readyMachine } from '../machineReady'
import { startOn } from '../machineStart'
import { isFullPath } from '../pathChecks'
import { leadReturn } from '../signInReturns'
import { sshHosts } from '../sshHosts'
import { wslDistributions } from '../wslDistributions'

function machineIn(value: unknown): Machine | null {
  const { kind, name } = (value ?? {}) as Partial<Machine>
  return (MACHINE_KINDS as readonly unknown[]).includes(kind) && typeof name === 'string' && usableMachineName(name) ? { kind: kind!, name } : null
}

const wordsOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Of a session's machine, whatever the page says it is; and an address the page names, if `read` finds a port of it there. */
function portOf(sessionId: unknown, address: unknown, read: typeof farPortOf): { machine: Machine; port: number } | null {
  const cwd = parseState(appState())?.sessions.find((s) => s.id === sessionId)?.cwd ?? ''
  const far = typeof address === 'string' && address.length <= 8192 ? read(address, cwd) : null
  const machine = parsePlace(cwd)?.machine
  return far && machine ? { machine, port: far.port } : null
}

const portsThere = (machine: Machine): PortThere => ({
  find: async (port) => farPort((command) => startOn(machine, command), await machineParts(machine), port),
  lead: async (forward) => startOn(machine, [...(await machineParts(machine)).helper, 'wait', String(forward.there), forward.at], undefined, forward),
})

/** Each agent's answer, till it is asked again: its command takes a second or two there. */
const agents = new Map<string, Promise<AgentReadiness>>()

export function agentOn(machine: Machine, vendor: VendorId, force: boolean): Promise<AgentReadiness> {
  const key = `${machineName(machine)}\n${vendor}`
  const known = agents.get(key)
  if (known && !force) return known
  const start = (command: string[]) => startOn(machine, command)
  const asked = machineParts(machine)
    // The environment too is read again: an agent just installed may have added its folder to PATH.
    .then(async (far) => (await farAgents(start, far, (await farEnv(start, far)).env, [vendor]))[vendor] ?? 'unknown')
    .catch((): AgentReadiness => 'unknown')
  agents.set(key, asked)
  // Only what will stay so is kept: one missing, not signed in or not answering may be put right meanwhile.
  void asked.then((readiness) => readiness !== 'ready' && agents.get(key) === asked && agents.delete(key))
  return asked
}

export function registerMachinesIpc(ipcMain: IpcMain): void {
  ipcMain.handle('machines:list', async (): Promise<MachineList> => ({ wsl: (await wslDistributions()).map(({ name, running }) => ({ name, running })), ssh: sshHosts() }))
  ipcMain.handle('machines:connect', async (e, value: unknown, agreed: unknown): Promise<MachineConnected> => {
    const machine = machineIn(value)
    if (!machine) return { ok: false, problem: 'unreachable', message: 'Not a name of a machine' }
    let percent: number | null | undefined
    const progress = (step: MachineProgress['step'], done: number, total: number): void => {
      const now = total ? Math.floor((done / total) * 100) : null
      if (now === percent || e.sender.isDestroyed()) return
      percent = now
      e.sender.send('machines:progress', { step, percent: now } satisfies MachineProgress)
    }
    try {
      await machineParts(machine, { agreed: agreed === true, progress })
    } catch (err) {
      return { ok: false, problem: err instanceof FarError ? err.problem : 'unreachable', message: wordsOf(err) }
    }
    const reached = await readyMachine(machine)
    if (reached.ok) return { ok: true }
    return reached.replacing ? { ok: false, problem: 'sessions', message: reached.replacing.why } : { ok: false, problem: 'unreachable', message: reached.error }
  })
  ipcMain.handle('machines:folders', async (_e, value: unknown, path: unknown) => {
    const machine = machineIn(value)
    if (!machine || typeof path !== 'string' || path.length > 4096 || path.includes('\0')) return { problem: 'missing' }
    try {
      return await farFolders((command) => startOn(machine, command), await machineParts(machine), path)
    } catch (err) {
      return { problem: 'failed', message: wordsOf(err) }
    }
  })
  ipcMain.handle('machines:send-files', async (_e, sessionId: unknown, given: unknown, chat: unknown): Promise<FilesThere> => {
    const session = parseState(appState())?.sessions.find((s) => s.id === sessionId)
    const machine = session ? parsePlace(session.cwd)?.machine : null
    const attachments = (Array.isArray(given) ? given : []).filter((a): a is ChatAttachment => !!a && typeof a === 'object' && isFullPath(a.path)).slice(0, 32)
    if (!machine || typeof sessionId !== 'string') return { ok: false, problem: 'send', name: '' }
    // Codex, and an agent in a terminal, open a picture themselves; to the others it goes in the message.
    const inMessage = chat === true && !!session && !usesCodexAppServer(session)
    const takes = inMessage && (!usesAcp(session) || acpTakesPictures(sessionId))
    return filesThere(
      attachments.map((a) => ({ path: a.path, image: a.image === true })),
      (path, bytes) => takes && sentAsPicture(path, bytes),
      async (path, name, bytes) => putFarFile((command) => startOn(machine, command), await machineParts(machine), sessionId, { path, name, bytes }, machineWord(machineName(machine))),
      !inMessage,
    )
  })
  ipcMain.handle('machines:port', async (e, sessionId: unknown, address: unknown): Promise<PortHere> => {
    const far = portOf(sessionId, address, farPortOf)
    if (!far) return { ok: false, message: 'Not an address on another machine' }
    return portHere(far.machine, far.port, portsThere(far.machine), () => e.sender.isDestroyed() || e.sender.send('machines:port-refused', { machine: far.machine.name, port: far.port }))
  })
  ipcMain.handle('machines:sign-in-return', async (e, sessionId: unknown, address: unknown): Promise<ReturnHere> => {
    const far = portOf(sessionId, address, returnPortOf)
    if (!far) return 'none'
    return leadReturn(far.machine, far.port, String(sessionId), portsThere(far.machine), () => e.sender.isDestroyed() || e.sender.send('machines:port-refused', { machine: far.machine.name, port: far.port }))
  })
  ipcMain.handle('machines:system', (_e, value: unknown) => {
    const machine = machineIn(value)
    return machine && machineSystem(machine)
  })
  ipcMain.handle('machines:agent', async (_e, value: unknown, vendor: unknown, force: unknown) => {
    const machine = machineIn(value)
    if (!machine || typeof vendor !== 'string' || !hasLaunchOptions(vendor as VendorId) || !partsReady(machine)) return null
    return agentOn(machine, vendor as VendorId, force === true)
  })
}
