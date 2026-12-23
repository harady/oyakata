// A Claude Code chat goes on on another machine: in a worktree made there in a copy of the same
// repository, with the commits and changes that were only here, and from a file with its
// conversation. Nothing here is changed or taken away by it but where the session is said to be; the
// conversation's own record here stays, for the history. What is read of the folder here is in
// moveSource.ts, what is done there in moveTarget.ts, and the order of it all in workLocation.ts.
//
// No key or sign-in goes along: Claude Code there uses its own.

import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { machineKey, parsePlace, placeText, worktreeOptions, type AgentReadiness, type Machine, type MovedFrom, type Session } from '@oyakata/core'
import { FAR_FILE_MAX_BYTES, type MoveProblem, type WorkLocationPlan, type WorkLocationResult } from '../shared/api'
import { savedSettings } from './appState'
import { conversationFile, openConversation } from './chatRead'
import { farAgents, putFarFile } from './farSession'
import { farMoveTarget, forgetSentTo, moveInFar } from './farWorktrees'
import { filesCleared, machineEnv, machineParts, reachForFolder } from './machineReady'
import { startOn } from './machineStart'
import { commitsHere, commitsToSend, holdsCommit, lookAtSource, packSource, type MoveSource } from './moveSource'
import type { MoveIn } from './moveTarget'
import { placeNow } from './worktrees'

/** What a plan to move there was made from, for the move itself. */
interface There {
  machine: Machine
  source: MoveSource
  /** Commits that are there and here. */
  known: string[]
  branch: MoveIn['branch']
  record: string
}
export type PlanThere = WorkLocationPlan & { there?: There }
type Moving = Session & { vendorSessionId: string }

/** When Claude Code was last seen ready on each machine: a move looks at everything again, twice, and to ask this takes seconds. */
const readyAt = new Map<string, number>()
const READY_MS = 2 * 60_000

async function claudeThere(machine: Machine): Promise<AgentReadiness | undefined> {
  const key = `${machine.kind}:${machine.name}`
  if (Date.now() - (readyAt.get(key) ?? -Infinity) < READY_MS) return 'ready'
  const { claude } = await farAgents((command) => startOn(machine, command), await machineParts(machine), await machineEnv(machine), ['claude'])
  if (claude === 'ready') readyAt.set(key, Date.now())
  return claude
}

/** How long a conversation is with what is in the file it came back here in (see Session.carried), before its own record starts. */
function wholeBytes(record: string): number {
  const parts = openConversation('claude', record)
  try {
    return parts.size
  } finally {
    parts.close()
  }
}

/** The file to send: the record itself, or one written in `folder` when what comes before it is in another. */
async function wholeRecord(record: string, folder: string): Promise<string> {
  const parts = openConversation('claude', record)
  try {
    if (parts.size === (await stat(record)).size) return record
    if (parts.size > FAR_FILE_MAX_BYTES) throw new Error('What is to be sent is larger than 100 MB.')
    const whole = join(folder, 'conversation.jsonl')
    await writeFile(whole, parts.read(0, parts.size), { mode: 0o600 })
    return whole
  } finally {
    parts.close()
  }
}

/** How the session would go to the repository at `target`, a place on another machine. Null when that cannot be told. */
export async function planThere(session: Moving, target: string): Promise<PlanThere | null> {
  const machine = parsePlace(target)?.machine
  const record = conversationFile('claude', session.vendorSessionId)
  if (!machine || !record) return null
  try {
    const from = await placeNow(session.cwd)
    const blockedBy = (blocked: MoveProblem, root = target): PlanThere => ({ root, from, to: { path: root, cwd: root, branch: null, commit: null, dirty: false }, blocked, revision: '' })
    const look = await lookAtSource(session.cwd)
    if (!look.ok) return blockedBy(look.problem)
    const { source } = look
    if (!(await reachForFolder(machine))) return blockedBy('apart')
    const [found, agent, recordBytes] = await Promise.all([
      farMoveTarget(target, { first: source.first, recent: source.recent, branch: source.branch }),
      claudeThere(machine),
      wholeBytes(record),
    ])
    if (!found) return blockedBy('no-repository-there')
    const root = placeText(machine, found.root)
    if (!found.same) return blockedBy('other-repository', root)
    if (agent === 'not-installed') return blockedBy('no-agent', root)
    if (agent === 'needs-sign-in') return blockedBy('signed-out', root)
    const known = await commitsHere(source.top, found.tips)
    const at = found.branch
    // What was done on that branch there would be left out, or have to be put together with this.
    if (at && !(known.includes(at.commit) && (await holdsCommit(source, at.commit)))) return blockedBy('ahead', root)
    const { lfs, which, ...commits } = await commitsToSend(source, known)
    if (lfs) return blockedBy('lfs', root)
    if (recordBytes > FAR_FILE_MAX_BYTES || source.changedBytes > FAR_FILE_MAX_BYTES) return blockedBy('large', root)
    // A branch another folder there has checked out is left to it.
    const branch = !source.branch ? null : at?.usedAt ? { name: found.freeName!, was: null } : { name: source.branch, was: at?.commit ?? null }
    return {
      root,
      from,
      to: { path: root, cwd: root, branch: branch?.name ?? null, commit: source.commit, dirty: source.changed.length > 0 },
      blocked: null,
      sends: { machine: machineKey(target)!, recordBytes, commits, changed: source.changed, deleted: source.deleted, stays: source.stays },
      // What is there may change too, and with it which commits go.
      revision: JSON.stringify([source.state, root, branch, session.vendorSessionId, which]),
      there: { machine, source, known, branch, record },
    }
  } catch (err) {
    console.warn(`A move to another machine could not be looked at: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/**
 * Sends it all and makes the worktree there, then has the session kept as being there (`keep`, which
 * says whether it was saved). Until then nothing of the session has changed, so one that fails goes
 * on here.
 */
export async function moveThere(session: Moving, plan: PlanThere, there: There, keep: (set: Record<string, unknown>, unset: string[]) => Promise<boolean>): Promise<WorkLocationResult> {
  const { machine, source, known, branch, record } = there
  const id = randomUUID()
  let folder: string | undefined
  const sent: string[] = []
  let done = false
  try {
    folder = await mkdtemp(join(tmpdir(), 'oyakata-move-'))
    const packed = await packSource(source, known, id, folder)
    const whole = await wholeRecord(record, folder)
    const send = async (path: string, name: string): Promise<string> => {
      const bytes = (await stat(path)).size
      if (bytes > FAR_FILE_MAX_BYTES) throw new Error('What is to be sent is larger than 100 MB.')
      const there = await putFarFile((command) => startOn(machine, command), await machineParts(machine), session.id, { path, name, bytes })
      sent.push(there)
      return there
    }
    // One begun before this session was on its way would take its files away.
    await filesCleared(machine)
    const sending = [send(whole, 'conversation.jsonl'), packed.file ? send(packed.file, 'move.bundle') : null] as const
    // Both to their end: one that comes there after the other failed is taken back too.
    await Promise.allSettled(sending)
    const [carried, bundle] = await Promise.all(sending)
    const { branchPrefix } = worktreeOptions(savedSettings())
    const made = await moveInFar(plan.root, { id, bundle, commit: source.commit, changes: packed.changes, branch, inside: source.inside, branchPrefix })
    if (!made.ok) return { ok: false, error: made.error }
    const tree = { root: made.root, path: made.path, branch: made.branch }
    const kept = await keep(
      {
        cwd: made.cwd,
        carried,
        movedFrom: {
          cwd: session.cwd,
          commit: source.commit,
          ...(source.branch ? { branch: source.branch } : {}),
          ...(packed.tree ? { tree: packed.tree } : {}),
          ...(session.worktree ? { worktree: session.worktree } : {}),
        } satisfies MovedFrom,
        // It goes on in a copy with a number of its own; the conversation here keeps its own.
        vendorSessionId: id,
        earlierVendorSessionIds: [...(session.earlierVendorSessionIds ?? []).filter((v) => v !== session.vendorSessionId), session.vendorSessionId].slice(-20),
        ...(made.keepsBranch ? { worktreeOnBranch: tree } : { worktree: tree }),
      },
      // The account and the other folders are of this computer.
      ['existingWorktree', made.keepsBranch ? 'worktree' : 'worktreeOnBranch', 'account', 'addedFolders'],
    )
    done = kept
    return kept ? { ok: true, cwd: made.cwd, goesOn: { vendorSessionId: id, carried } } : { ok: false, error: 'The new location could not be saved, so the conversation stays where it was. A worktree made for it is still there:', left: made.path }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    if (!done && sent.length && !(await forgetSentTo(plan.root, sent).catch(() => false))) console.warn('What was sent for a move that failed is still on that machine, until its old files are looked at.')
    if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {})
  }
}
