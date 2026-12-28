// A Claude Code or Codex chat that was moved to another machine comes back: into a new worktree here,
// always, with the commits and changes made there, and with the whole conversation: Claude Code from a
// file with it, Codex from a conversation begun here and given it (see codexHandOver.ts). The folder it
// once left is never written to, nor is the one there: both stay, for the person to look at or remove.
// What is read there is in moveOut.ts, how it is fetched in moveBack.ts, and the worktree is made as
// for a move the other way (moveTarget.ts).

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { app } from 'electron'
import { accountComingBack, cleanStartingPoint, machineKey, parsePlace, placeText, vendorAccounts, worktreeOptions, type AppState, type Session, type VendorAccount } from '@oyakata/core'
import { FAR_FILE_MAX_BYTES, type GoesOn, type MoveProblem, type WorkLocationPlan, type WorkLocationResult } from '../shared/api'
import { appState, savedSettings } from './appState'
import { dropCarriedFolder, makeCarriedFolder } from './carriedFiles'
import { codexOverOn } from './chatWatch'
import { handOverToCodex, linesHandedOver, takesHandOver } from './codexHandOver'
import { farMoveSends, farMoveSource, fetchFromFar } from './farWorktrees'
import { reachForFolder } from './machineReady'
import type { MoveSource } from './moveSource'
import { keepMade, lookAtTarget, moveIn, type MoveIn } from './moveTarget'
import { agentHere } from './agentHere'
import { sideProgramHere } from './sideProgram'
import type { StartPiped } from '../shared/pipedProgram'
import { makeAccountFolder } from './vendorHome'

/** What a plan to come back was made from, for the move itself. */
interface Here {
  source: MoveSource
  /** Commits that are there and here. */
  known: string[]
  branch: MoveIn['branch']
  /** Claude is in a worktree there it entered by itself: what it does is not in the session's folder. */
  entered: boolean
  /** The one it goes on with here; undefined is the agent's usual one. */
  account: VendorAccount | undefined
}
export type PlanHere = WorkLocationPlan & { here?: Here }
type Moving = Session & { vendorSessionId: string }

const NOT_SAVED = 'The new location could not be saved, so the conversation stays where it was.'
const CODEX_REFUSED = 'Codex here did not take the conversation, so it stays where it was.'

/** A folder in a checkout, as another machine says it: nothing that leads out of one. */
const staysInside = (path: unknown): path is string => typeof path === 'string' && !isAbsolute(path) && !/^[A-Za-z]:/.test(path) && !path.split(/[\\/]/).includes('..')

/** Codex on this computer, run in `folder` beside the sessions with the account the conversation goes on with. */
const codexIn = (folder: string, account: VendorAccount | undefined): StartPiped => {
  // Codex does not start where the account's folder was removed since the app started; with an empty one it asks for a sign-in.
  if (account) makeAccountFolder(account.folder)
  const { command, env } = agentHere(savedSettings(), 'codex', account)
  return sideProgramHere(command, folder, env)
}

/** Whether Codex here can be given a conversation. */
async function codexHere(folder: string, account: VendorAccount | undefined): Promise<MoveProblem | null> {
  try {
    return (await takesHandOver(codexIn(folder, account), app.getVersion())) ? null : 'old-agent'
  } catch {
    return 'no-agent'
  }
}

/** How the session would come to the repository of `target`, a folder here. Null when that cannot be told. */
export async function planHere(session: Moving, target: string): Promise<PlanHere | null> {
  const machine = parsePlace(session.cwd)?.machine
  if (!machine) return null
  try {
    const nothing = (path: string) => ({ path, cwd: path, branch: null, commit: null, dirty: false })
    const blockedBy = (blocked: MoveProblem, root = target): PlanHere => ({ root, from: nothing(session.cwd), to: nothing(root), blocked, revision: '' })
    if (!(await reachForFolder(machine))) return blockedBy('apart')
    const codex = session.vendor === 'codex'
    const said = await farMoveSource(session.cwd, session.vendorSessionId, session.carried, codex)
    if (!said) return null
    if (!said.look.ok) return blockedBy(said.look.problem)
    if (said.recordBytes === null) return blockedBy('no-record')
    // A name git would not have made is not taken from there: the worktree gets a branch of its own.
    const source = { ...said.look.source, branch: cleanStartingPoint(said.look.source.branch) ?? null }
    if (!staysInside(source.inside)) return null
    const found = await lookAtTarget(target, { first: source.first, recent: source.recent, branch: source.branch })
    if (!found) return blockedBy('no-repository-there')
    if (!found.same) return blockedBy('other-repository', found.root)
    const state = appState() as AppState | null
    const account = state ? accountComingBack(state, session, found.root) : undefined
    const wrong = codex ? await codexHere(found.root, account) : null
    if (wrong) return blockedBy(wrong, found.root)
    const at = found.branch
    const sends = await farMoveSends(session.cwd, { top: source.top, commit: source.commit, tips: found.tips, ...(at ? { at: at.commit } : {}) })
    if (!sends) return null
    if (sends.lfs) return blockedBy('lfs', found.root)
    if (said.recordBytes > FAR_FILE_MAX_BYTES || source.changedBytes > FAR_FILE_MAX_BYTES) return blockedBy('large', found.root)
    // One checked out here, as in the folder the chat once left, or with commits of its own, is left as it is.
    const branch = !source.branch ? null : at && (at.usedAt || !sends.holds) ? { name: found.freeName!, was: null } : { name: source.branch, was: at?.commit ?? null }
    const dirty = source.changed.length > 0
    return {
      root: found.root,
      from: { path: placeText(machine, source.top), cwd: session.cwd, branch: source.branch, commit: source.commit, dirty },
      to: { path: found.root, cwd: found.root, branch: branch?.name ?? null, commit: source.commit, dirty },
      blocked: null,
      sends: { machine: machineKey(session.cwd)!, back: true, recordBytes: said.recordBytes, ...(said.compacted ? { compacted: said.compacted } : {}), commits: sends.commits, changed: source.changed, deleted: source.deleted, stays: source.stays },
      ...(vendorAccounts(savedSettings(), session.vendor).length ? { account: account?.name ?? null } : {}),
      revision: JSON.stringify([source.state, found.root, branch, session.vendorSessionId, sends.which, account?.folder ?? null]),
      here: { source, known: sends.known, branch, entered: said.entered, account },
    }
  } catch (err) {
    console.warn(`A move back from another machine could not be looked at: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/**
 * Fetches it all and makes the worktree here, then has the session kept as being here (`keep`, which
 * says whether it was saved). Until then nothing of the session has changed, so one that fails goes
 * on there.
 */
export async function moveHere(session: Moving, plan: PlanHere, here: Here, keep: (set: Record<string, unknown>, unset: string[]) => Promise<boolean>): Promise<WorkLocationResult> {
  const { source, known, branch, account } = here
  // Looked for before the worktree is made: when it is gone, the new one can take its place by name.
  const left = session.movedFrom && existsSync(session.movedFrom.cwd) ? session.movedFrom.cwd : undefined
  const id = randomUUID()
  let done = false
  try {
    const into = await makeCarriedFolder(id)
    const codex = session.vendor === 'codex'
    const got = await fetchFromFar(session.cwd, { id, conversation: session.vendorSessionId, ...(codex ? { codex } : {}), ...(session.carried ? { carried: session.carried } : {}), state: source.state, known }, into)
    const { folder, branchPrefix } = worktreeOptions(savedSettings())
    const made = await moveIn(plan.root, { id, bundle: got.bundle, commit: source.commit, changes: got.changes, branch, inside: source.inside, branchPrefix, ...(folder ? { folder } : {}) })
    if (!made.ok) return { ok: false, error: made.error }
    const tree = { root: made.root, path: made.path, branch: made.branch }
    /** Where it goes on: in a conversation with a number of its own, as it did there. */
    let goesOn: GoesOn = { vendorSessionId: id, carried: got.record }
    let why = NOT_SAVED
    const keepAs = (): Promise<boolean> => keep(
      {
        cwd: made.cwd,
        ...goesOn,
        ...(account ? { account } : {}),
        earlierVendorSessionIds: [...(session.earlierVendorSessionIds ?? []).filter((v) => v !== session.vendorSessionId), session.vendorSessionId].slice(-20),
        ...(made.keepsBranch ? { worktreeOnBranch: tree } : { worktree: tree }),
      },
      ['movedFrom', 'existingWorktree', made.keepsBranch ? 'worktree' : 'worktreeOnBranch', ...(account ? [] : ['account']), 'addedFolders'],
    )
    const kept = await keepMade(made, { branch, commit: source.commit }, async () => {
      if (!codex) return keepAs()
      why = CODEX_REFUSED
      const items = await linesHandedOver(await readFile(got.record, 'utf8'))
      const thread = await handOverToCodex(codexIn(made.cwd, account), { cwd: made.cwd, model: session.launch?.model, items, version: app.getVersion() }, async (thread) => {
        const here = (await codexOverOn(null, thread))?.count
        if (here !== items.length) throw new Error(`it holds ${here ?? 'none'} of ${items.length} entries`)
        why = NOT_SAVED
        goesOn = { vendorSessionId: thread }
        return keepAs()
      }).catch((err: unknown) => {
        console.warn(`A conversation was not handed over to Codex here: ${err instanceof Error ? err.message : String(err)}`)
        return null
      })
      return thread !== null
    })
    // The file that came is Claude Code's to go on from; Codex has it all in a record of its own.
    done = kept.ok && !codex
    if (!kept.ok) return { ok: false, error: kept.left ? `${why} A worktree made for it is still there:` : why, ...(kept.left ? { left: kept.left } : {}) }
    return { ok: true, cwd: made.cwd, goesOn: { ...goesOn, account }, stays: plan.from.path, ...(left ? { left } : {}) }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    if (!done) await dropCarriedFolder(id)
  }
}
