import { isHere, machineKey, parsePlace, placeText, type BranchChanges } from '@oyakata/core'
import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { discardChangeFile, discardDiffHunk } from '../changes'
import { discardChangeFiles } from '../changesAtOnce'
import { repositoriesInside } from '../repositoriesInside'
import { changeActions, changeCalls } from '../farCalls/changes'
import { askFar, farRepositoriesInside } from '../farFolder'
import { isFar } from '../farFiles'
import { keptBeforeDiscard } from '../keptBeforeDiscard'
import { showsElsewhere } from '../farPages'
import { farRepositoryNameSoon } from '../farRepositories'
import { previewFarPullRequest, publishFarPullRequest } from '../farPullRequest'
import { githubRepositoryOf, previewChangesPullRequest, previewChangesRepository, publishChangesPullRequest, publishChangesRepository } from '../changePublish'
import { draftChangesText } from '../changesDraft'
import { isLocalPath } from '../pathChecks'
import { noteMadePullRequest } from '../pullRequests'
import { gitHead } from '../worktrees'
import { send } from '../mainContext'
import type { PullRequestDraft } from '../../shared/api'

const elsewhere = (folder: unknown): folder is string => typeof folder === 'string' && !isHere(folder)
const APART: BranchChanges = { uncommitted: [], committed: [], base: null, unread: true, apart: true }
/** The folder to be trusted first, as this computer knows it: the answer has it as its own machine does. */
const placed = (folder: string, answer: unknown): unknown => {
  const trust = answer && typeof answer === 'object' && 'trust' in answer ? answer.trust : undefined
  return typeof trust === 'string' ? { ...(answer as object), trust: placeText(parsePlace(folder)!.machine, trust) } : answer
}
/** Cut off, something asked for may have been done all the same. */
const CUT_OFF = { ok: false, error: 'That machine is not connected, or was cut off before it answered. Look at the changes again before you repeat this.' }

/** `trash`: moves a file to the trash of this computer. */
export function registerChangesIpc(ipcMain: IpcMain, trash: (path: string) => Promise<void>): void {
  /** What a session's folder has changed, read where the folder is. `apart`: said while its machine is not connected. */
  const read = (call: Exclude<keyof typeof changeCalls, 'changes:repositories'>, apart: unknown) => async (e: IpcMainInvokeEvent, folder: unknown, ...args: unknown[]): Promise<unknown> => {
    if (!elsewhere(folder)) return (changeCalls[call] as (...given: unknown[]) => Promise<unknown>)(folder, ...args.map((arg) => arg ?? undefined))
    showsElsewhere(e.sender)
    const answer = await askFar(folder, call, (path) => [path, ...args])
    if (answer.ok) return answer.value
    if (answer.why === 'apart') return apart
    throw new Error(answer.message)
  }
  /** Changes something in a session's folder, where the folder is. `cutOff`: the answer when its machine gives none. */
  const act = (call: keyof typeof changeActions, cutOff: unknown) => async (e: IpcMainInvokeEvent, folder: unknown, ...args: unknown[]): Promise<unknown> => {
    if (!elsewhere(folder)) return (changeActions[call] as (...given: unknown[]) => Promise<unknown>)(folder, ...args)
    showsElsewhere(e.sender)
    const answer = await askFar(folder, call, (path) => [path, ...args])
    if (answer.ok) return placed(folder, answer.value)
    if (answer.why === 'apart') return cutOff
    throw new Error(answer.message)
  }
  const headElsewhere = read('folder:head', null)
  ipcMain.handle('folder:head', (e, folder: unknown) => (isLocalPath(folder) ? gitHead(folder) : headElsewhere(e, folder)))
  ipcMain.handle('changes:list', read('changes:list', APART))
  ipcMain.handle('changes:branches', read('changes:branches', []))
  ipcMain.handle('changes:commits', read('changes:commits', []))
  ipcMain.handle('changes:operation', read('changes:operation', null))
  ipcMain.handle('changes:diff', read('changes:diff', null))
  ipcMain.handle('changes:submodule', read('changes:submodule', null))
  ipcMain.handle('changes:submodule-diff', read('changes:submodule-diff', null))
  ipcMain.handle('changes:images', read('changes:images', null))
  ipcMain.handle('changes:conflict', read('changes:conflict', null))
  ipcMain.handle('changes:stamps', read('changes:stamps', []))
  ipcMain.handle('changes:repositories', async (e, folders: unknown) => {
    const asked = Array.isArray(folders) ? folders.slice(0, 50) : []
    const far = asked.filter(elsewhere)
    if (far.length) showsElsewhere(e.sender)
    const there = await Promise.all(far.map(async (folder) => [folder, await farRepositoriesInside(folder)] as const))
    return { ...await repositoriesInside(asked.filter((folder) => !elsewhere(folder))), ...Object.fromEntries(there.filter(([, inside]) => inside.length)) }
  })
  ipcMain.handle('changes:checkout-branches', read('changes:checkout-branches', null))
  const switchBranch = act('changes:switch', CUT_OFF)
  ipcMain.handle('changes:switch', (e, folder: unknown, name, create, working: unknown, confirmed, commit) => switchBranch(e, folder, name, create,
    // The agents at work on that machine, by their folders there.
    elsewhere(folder) && Array.isArray(working) ? working.flatMap((at) => (typeof at === 'string' && machineKey(at) === machineKey(folder) ? parsePlace(at)?.path ?? [] : [])) : working, confirmed, commit))
  ipcMain.handle('changes:commit-email', read('changes:commit-email', null))
  ipcMain.handle('changes:publish-state', read('changes:publish-state', null))
  ipcMain.handle('changes:confirm-history', act('changes:confirm-history', CUT_OFF))
  ipcMain.handle('changes:undo-commit', act('changes:undo-commit', CUT_OFF))
  ipcMain.handle('changes:preview-repository', (_e, folder, revision) => previewChangesRepository(folder, revision))
  ipcMain.handle('changes:publish-repository', (_e, folder, revision, draft) => publishChangesRepository(folder, revision, draft))
  ipcMain.handle('changes:github-repository', (_e, folder) => (isFar(folder) ? farRepositoryNameSoon(folder) : githubRepositoryOf(folder)))
  ipcMain.handle('changes:commit', act('changes:commit', CUT_OFF))
  ipcMain.handle('changes:commit-all', act('changes:commit-all', CUT_OFF))
  ipcMain.handle('changes:push', act('changes:push', CUT_OFF))
  ipcMain.handle('changes:stop-push', act('changes:stop-push', false))
  const progress = read('changes:push-progress', null)
  // A window gpg opens on another machine is not behind this one: not said of a folder there.
  ipcMain.handle('changes:push-progress', async (e, folder: unknown) => {
    const now = await progress(e, folder)
    if (!elsewhere(folder) || !now || typeof now !== 'object') return now
    const { keyWindow: _there, ...rest } = now as { keyWindow?: unknown }
    return rest
  })
  ipcMain.handle('changes:pull', act('changes:pull', CUT_OFF))
  ipcMain.handle('changes:merge-origin', act('changes:merge-origin', CUT_OFF))
  ipcMain.handle('changes:preview-pr', (_e, folder: unknown, revision) => (elsewhere(folder) ? previewFarPullRequest(folder, revision) : previewChangesPullRequest(folder, revision)))
  ipcMain.handle('changes:create-pr', async (_e, folder: unknown, revision, draft) => {
    const made = await (elsewhere(folder) ? publishFarPullRequest(folder, revision, draft) : publishChangesPullRequest(folder, revision, draft))
    // Made only of a folder and a draft that were checked.
    const pullRequest = made.ok ? await noteMadePullRequest(folder as string, draft as PullRequestDraft, made.url) : undefined
    return pullRequest ? { ...made, pullRequest } : made
  })
  ipcMain.handle('changes:draft-text', (_e, folder, revision, kind, sessionId, base) => draftChangesText(folder, revision, kind, sessionId, base))
  const keptChanged = () => send('files-before:changed')
  // Here a new file goes to the trash and an edited one is kept first; another machine has none, and it is deleted there for good.
  const discardElsewhere = act('changes:discard', 'failed')
  ipcMain.handle('changes:discard', (e, folder: unknown, path, untracked, stamp, unkeptToo) => (elsewhere(folder) ? discardElsewhere(e, folder, path, untracked, stamp)
    : keptBeforeDiscard(folder, untracked ? [] : [path], unkeptToo === true, () => discardChangeFile(folder, path, untracked, stamp, trash), keptChanged)))
  const discardAllElsewhere = act('changes:discard-all', 'failed')
  ipcMain.handle('changes:discard-all', (e, folder: unknown, files, unkeptToo) => (elsewhere(folder) ? discardAllElsewhere(e, folder, files)
    : keptBeforeDiscard(folder, Array.isArray(files) ? files.flatMap((file) => (file && !file.untracked ? [file.path] : [])) : [], unkeptToo === true, () => discardChangeFiles(folder, files, trash), keptChanged)))
  ipcMain.handle('changes:stage-all', act('changes:stage-all', 'failed'))
  const discardHunkElsewhere = act('changes:discard-hunk', 'failed')
  ipcMain.handle('changes:discard-hunk', (e, folder: unknown, path, revision, hunk, unkeptToo) => (elsewhere(folder) ? discardHunkElsewhere(e, folder, path, revision, hunk)
    : keptBeforeDiscard(folder, [path], unkeptToo === true, () => discardDiffHunk(folder, path, revision, hunk), keptChanged)))
  ipcMain.handle('changes:continue', act('changes:continue', 'failed'))
  ipcMain.handle('changes:abort', act('changes:abort', 'failed'))
  ipcMain.handle('changes:stage', act('changes:stage', 'failed'))
  ipcMain.handle('changes:stage-hunk', act('changes:stage-hunk', 'failed'))
}
