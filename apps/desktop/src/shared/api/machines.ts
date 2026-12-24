// The part of the bridge (see ../api.ts) that is about other machines a session can run on: a WSL
// distribution on this computer, or a computer reached over SSH.

import type { AgentReadiness, ChatAttachment, Machine, VendorId } from '@oyakata/core'
import type { FarFolders } from '../farJobs'

export type { FarFolders }

/** Those there are to pick from. */
export interface MachineList {
  /** The distributions of WSL 2; none elsewhere than on Windows. `running` as the list was read; null when not known. */
  wsl: { name: string; running: boolean | null }[]
  /** The names in the person's own settings for ssh. */
  ssh: string[]
}

/**
 * Why a machine could not be made ready (see FarProblem in src/main/farParts.ts); `sessions`: its host
 * is of an earlier version, and replacing it ends what it runs.
 */
export type MachineProblem = 'first' | 'unreachable' | 'system' | 'download' | 'send' | 'runtime' | 'sessions'

export type MachineConnected = { ok: true } | { ok: false; problem: MachineProblem; message: string }

export interface MachineProgress {
  step: 'download' | 'send'
  percent: number | null
}

/**
 * Files for an agent on another machine, with the paths they have there; or the one that could not go:
 * a folder, one too large (FAR_FILE_MAX_BYTES), one that is not there to read, or one the sending of failed.
 */
export type FilesThere = { ok: true; attachments: ChatAttachment[] } | { ok: false; problem: 'folder' | 'large' | 'gone' | 'send'; name: string }

/** The port of this computer that leads to one of a machine over SSH, or why there is none. */
export type PortHere = { ok: true; port: number } | { ok: false; message: string }

/**
 * Whether the browser gets back to a command there from a page to sign in at: `none` when nothing waits for it
 * there, `in-use` when the port it is sent back by is another program's here; or why the machine is not reached.
 */
export type ReturnHere = 'ready' | 'none' | 'in-use' | { error: string }

export interface MachinesApi {
  listMachines(): Promise<MachineList>
  /** Makes it ready and reaches its host. `agreed`: Oyakata may put its parts on one that has none yet. */
  connectMachine(machine: Machine, agreed: boolean): Promise<MachineConnected>
  /** How far the parts are, of the machine this window connects to. */
  onMachineProgress(listener: (progress: MachineProgress) => void): () => void
  /** A folder of a machine connected to and those in it; its person's home without `path`. */
  machineFolders(machine: Machine, path: string): Promise<FarFolders | { problem: 'failed'; message: string }>
  /** Sends files to the machine a session runs on. `chat`: its message holds its images themselves, so those stay as they are. */
  sendFilesThere(sessionId: string, attachments: readonly ChatAttachment[], chat: boolean): Promise<FilesThere>
  /** Whether an agent is there and signed in; null for a machine not connected to since the app started, which this does not do. */
  machineAgent(machine: Machine, vendor: VendorId, force?: boolean): Promise<AgentReadiness | null>
  /** What a machine is, as Node names it (`darwin` for a Mac); null for one not reached since the app started. */
  machineSystem(machine: Machine): Promise<'linux' | 'darwin' | 'win32' | null>
  /** Leads a port of this computer to the one a link of a session names on its machine. For a link the person opens. */
  machinePort(sessionId: string, address: string): Promise<PortHere>
  /** Has the browser get back to the machine of a session from a page to sign in at, for one the person opens. */
  signInReturn(sessionId: string, address: string): Promise<ReturnHere>
  /** Another machine answers to this name (see machineKey): what the person trusted there no longer holds. */
  onMachineReplaced(listener: (machine: string) => void): () => void
  /** A page was asked for through such a port, and that machine's SSH server lets none through. */
  onMachinePortRefused(listener: (refused: { machine: string; port: number }) => void): () => void
}
