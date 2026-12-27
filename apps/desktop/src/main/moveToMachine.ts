// A Claude Code or Codex chat goes on on another machine: in a worktree made there in a copy of the
// same repository, with the commits and changes that were only here, and with its conversation: Claude
// Code from a file with it, Codex from a conversation begun there and given what this one holds (see
// codexHandOver.ts). Nothing here is changed or taken away by it but where the session is said to be;
// the conversation's own record here stays, for the history. What is read of the folder here is in
// moveSource.ts, what is done there in moveTarget.ts, and the order of it all in workLocation.ts.
//
// No key or sign-in goes along: the agent there uses its own.

import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import { machineKey, parsePlace, placeText, vendorCommand, worktreeOptions, type AgentReadiness, type CodexItem, type Machine, type MovedFrom, type Session } from '@oyakata/core'
import { FAR_FILE_MAX_BYTES, type MoveProblem, type WorkLocationPlan, type WorkLocationResult } from '../shared/api'
import { savedSettings } from './appState'
import { conversationFile, openConversation } from './chatRead'
import { codexOverOn } from './chatWatch'
import { handOverToCodex, takesHandOver } from './codexHandOver'
import { machineName } from './farConversations'
import { AnotherMachine, farAgents, putFarFile } from './farSession'
import { machineWord } from './machineIdentity'
import { farMoveTarget, forgetSentTo, moveInFar, takeBackFar } from './farWorktrees'
import { filesCleared, machineEnv, machineParts, machineSide, reachForFolder } from './machineReady'
import { startOn } from './machineStart'
import { commitsHere, commitsToSend, holdsCommit, lookAtSource, packSource, type MoveSource } from './moveSource'
import type { MoveIn } from './moveTarget'
import { placeNow } from './worktrees'

/** What a plan to move there was made from, for the move itself. */
interface There {
  machine: Machine
  /** Which machine that was (see machineWord), when it was known. */
  word: string | null
  source: MoveSource
  /** Commits that are there and here. */
  known: string[]
  branch: MoveIn['branch']
}
export type PlanThere = WorkLocationPlan & { there?: There }
type Moving = Session & { vendorSessionId: string }

/** When an agent was last seen ready on each machine: a move looks at everything again, twice, and to ask this takes seconds. */
const readyAt = new Map<string, number>()
const READY_MS = 2 * 60_000

/** Codex on `machine` (reached), run in a folder there beside the sessions. */
async function codexOn(machine: Machine, folder: string) {
  const start = await machineSide(machine, vendorCommand(savedSettings(), 'codex'), folder)
  if (!start) throw new Error('That machine is not connected.')
  return start
}

/** Whether the agent there can go on with a conversation; `old`: one too old to be given it. */
async function agentThere(machine: Machine, vendor: 'claude' | 'codex', folder: string): Promise<AgentReadiness | 'old' | undefined> {
  const key = `${vendor} ${machine.kind}:${machine.name}`
  if (Date.now() - (readyAt.get(key) ?? -Infinity) < READY_MS) return 'ready'
  const said = (await farAgents((command) => startOn(machine, command), await machineParts(machine), await machineEnv(machine), [vendor]))[vendor]
  if (vendor === 'codex' && said !== 'not-installed' && said !== 'needs-sign-in' && !(await takesHandOver(await codexOn(machine, folder), app.getVersion()))) return 'old'
  if (said === 'ready') readyAt.set(key, Date.now())
  return said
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

/** What Codex is given of a conversation. Throws when there is no record of it, or too much of it. */
async function itemsOf(conversation: string): Promise<CodexItem[]> {
  const over = await codexOverOn(null, conversation, true)
  if (!over?.items) throw new Error('The conversation was not found here.')
  if (over.bytes > FAR_FILE_MAX_BYTES) throw new Error('What is to be sent is larger than 100 MB.')
  return over.items
}

/** How the session would go to the repository at `target`, a place on another machine. Null when that cannot be told. */
export async function planThere(session: Moving, target: string): Promise<PlanThere | null> {
  const { machine, path: folder } = parsePlace(target) ?? {}
  const vendor = session.vendor === 'codex' ? 'codex' : 'claude'
  const record = conversationFile(vendor, session.vendorSessionId)
  if (!machine || !folder || !record) return null
  try {
    const from = await placeNow(session.cwd)
    const blockedBy = (blocked: MoveProblem, root = target): PlanThere => ({ root, from, to: { path: root, cwd: root, branch: null, commit: null, dirty: false }, blocked, revision: '' })
    const look = await lookAtSource(session.cwd)
    if (!look.ok) return blockedBy(look.problem)
    const { source } = look
    if (!(await reachForFolder(machine))) return blockedBy('apart')
    const [found, agent, over] = await Promise.all([
      farMoveTarget(target, { first: source.first, recent: source.recent, branch: source.branch }),
      agentThere(machine, vendor, folder),
      vendor === 'codex' ? codexOverOn(null, session.vendorSessionId) : null,
    ])
    if (vendor === 'codex' && !over) return null
    const recordBytes = over ? over.bytes : wholeBytes(record)
    if (!found) return blockedBy('no-repository-there')
    const root = placeText(machine, found.root)
    if (!found.same) return blockedBy('other-repository', root)
    if (agent === 'not-installed') return blockedBy('no-agent', root)
    if (agent === 'needs-sign-in') return blockedBy('signed-out', root)
    if (agent === 'old') return blockedBy('old-agent', root)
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
      sends: { machine: machineKey(target)!, recordBytes, ...(over?.compacted ? { compacted: over.cut ? 'cut' as const : 'whole' as const } : {}), commits, changed: source.changed, deleted: source.deleted, stays: source.stays },
      // What is there may change too, and with it which commits go.
      revision: JSON.stringify([source.state, root, branch, session.vendorSessionId, which]),
      there: { machine, word: machineWord(machineName(machine)), source, known, branch },
    }
  } catch (err) {
    console.warn(`A move to another machine could not be looked at: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

const ANOTHER = 'Another machine answers to this name now, so the conversation stays where it was.'
const STILL_THERE = 'A worktree made for it is still there:'

/**
 * Has Codex there go on with `items` in `cwd`, a place there. The session is kept as being in that
 * conversation (`keepAs`) only once it was read there with all of them; until then it is taken back.
 */
async function giveToCodex(machine: Machine, cwd: string, model: string | undefined, items: readonly CodexItem[], keepAs: (thread: string) => Promise<boolean>): Promise<{ thread: string } | { thread: null; error: string }> {
  const folder = parsePlace(cwd)!.path
  let saved = true
  try {
    const thread = await handOverToCodex(await codexOn(machine, folder), { cwd: folder, model, items, version: app.getVersion() }, async (thread) => {
      const there = (await codexOverOn(machine, thread))?.count
      if (there !== items.length) throw new Error(`it holds ${there ?? 'an unknown number'} of ${items.length} entries`)
      return (saved = await keepAs(thread))
    })
    if (thread) return { thread }
  } catch (err) {
    console.warn(`A conversation was not handed over to Codex on another machine: ${err instanceof Error ? err.message : String(err)}`)
  }
  return { thread: null, error: saved ? 'Codex there did not take the conversation, so it stays where it was.' : 'The new location could not be saved, so the conversation stays where it was.' }
}

/**
 * Sends it all and makes the worktree there, then has the session kept as being there (`keep`, which
 * says whether it was saved). Until then nothing of the session has changed, so one that fails goes
 * on here.
 */
export async function moveThere(session: Moving, plan: PlanThere, there: There, keep: (set: Record<string, unknown>, unset: string[]) => Promise<boolean>): Promise<WorkLocationResult> {
  const { machine, word, source, known, branch } = there
  const id = randomUUID()
  let folder: string | undefined
  const sent: string[] = []
  let done = false
  try {
    folder = await mkdtemp(join(tmpdir(), 'oyakata-move-'))
    const packed = await packSource(source, known, id, folder)
    // Read again: the agent was stopped since the plan was made.
    const items = session.vendor === 'codex' ? await itemsOf(session.vendorSessionId) : null
    const record = items ? null : conversationFile('claude', session.vendorSessionId)
    if (!items && !record) throw new Error('The conversation was not found here.')
    const whole = record && (await wholeRecord(record, folder))
    const send = async (path: string, name: string): Promise<string> => {
      const bytes = (await stat(path)).size
      if (bytes > FAR_FILE_MAX_BYTES) throw new Error('What is to be sent is larger than 100 MB.')
      const there = await putFarFile((command) => startOn(machine, command), await machineParts(machine), session.id, { path, name, bytes }, word)
      sent.push(there)
      return there
    }
    // One begun before this session was on its way would take its files away.
    await filesCleared(machine)
    const sending = [whole ? send(whole, 'conversation.jsonl') : null, packed.file ? send(packed.file, 'move.bundle') : null] as const
    // Both to their end: one that comes there after the other failed is taken back too.
    await Promise.allSettled(sending)
    const [carried, bundle] = await Promise.all(sending)
    if (word && machineWord(machineName(machine)) !== word) throw new Error(ANOTHER)
    const { branchPrefix } = worktreeOptions(savedSettings())
    const made = await moveInFar(plan.root, { id, bundle, commit: source.commit, changes: packed.changes, branch, inside: source.inside, branchPrefix })
    if (!made.ok) return { ok: false, error: made.error }
    const tree = { root: made.root, path: made.path, branch: made.branch }
    /** The session as it is kept there, in the conversation it goes on in: one with a number of its own, as the one here keeps its own. */
    const keepAs = (vendorSessionId: string): Promise<boolean> => keep(
      {
        cwd: made.cwd,
        ...(carried ? { carried } : {}),
        movedFrom: {
          cwd: session.cwd,
          commit: source.commit,
          ...(source.branch ? { branch: source.branch } : {}),
          ...(packed.tree ? { tree: packed.tree } : {}),
          ...(session.worktree ? { worktree: session.worktree } : {}),
          account: session.account ?? null,
        } satisfies MovedFrom,
        vendorSessionId,
        earlierVendorSessionIds: [...(session.earlierVendorSessionIds ?? []).filter((v) => v !== session.vendorSessionId), session.vendorSessionId].slice(-20),
        ...(made.keepsBranch ? { worktreeOnBranch: tree } : { worktree: tree }),
      },
      // The account and the other folders are of this computer; the account is there again once it comes back.
      ['existingWorktree', made.keepsBranch ? 'worktree' : 'worktreeOnBranch', 'account', 'addedFolders'],
    )
    if (items) {
      const given = await giveToCodex(machine, made.cwd, session.launch?.model, items, keepAs)
      done = given.thread !== null
      if (given.thread !== null) return { ok: true, cwd: made.cwd, goesOn: { vendorSessionId: given.thread } }
      const gone = await takeBackFar(made.path, { branch, commit: source.commit }).catch(() => false)
      return { ok: false, error: gone ? given.error : `${given.error} ${STILL_THERE}`, ...(gone ? {} : { left: made.path }) }
    }
    done = await keepAs(id)
    return done ? { ok: true, cwd: made.cwd, goesOn: { vendorSessionId: id, carried: carried! } } : { ok: false, error: 'The new location could not be saved, so the conversation stays where it was. A worktree made for it is still there:', left: made.path }
  } catch (err) {
    return { ok: false, error: err instanceof AnotherMachine ? ANOTHER : err instanceof Error ? err.message : String(err) }
  } finally {
    if (!done && sent.length && !(await forgetSentTo(plan.root, sent).catch(() => false))) console.warn('What was sent for a move that failed is still on that machine, until its old files are looked at.')
    if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {})
  }
}
