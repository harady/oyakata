import { isHere, type BranchChanges } from '@oyakata/core'
import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron'
import { repositoriesInside } from '../repositoriesInside'
import { abortGitOperation, continueGitOperation, discardChangeFile, stageChangeFile, stageDiffHunk } from '../changes'
import { changeCalls } from '../farCalls/changes'
import { askFar, farRepositoriesInside, onLookAgainFar } from '../farFolder'
import { changesPublishState, checkoutBranches, switchBranch, commitStagedChanges, confirmHistoryChange, draftChangesText, githubRepositoryOf, previewChangesPullRequest, previewChangesRepository, publishChangesPullRequest, publishChangesRepository, pullChangesBranch, pushChangesBranch } from '../changePublish'

const elsewhere = (folder: unknown): folder is string => typeof folder === 'string' && !isHere(folder)
const APART: BranchChanges = { uncommitted: [], committed: [], base: null, unread: true, apart: true }

export function registerChangesIpc(ipcMain: IpcMain): void {
  // The pages that show a folder on another machine: told to look again (see onLookAgainFar).
  const pages = new Set<WebContents>()
  const note = (page: WebContents): void => {
    if (pages.has(page)) return
    pages.add(page)
    page.once('destroyed', () => pages.delete(page))
  }
  onLookAgainFar(() => {
    for (const page of pages) page.send('changes:look-again')
  })
  /** What a session's folder has changed, read where the folder is. `apart`: said while its machine is not connected. */
  const read = (call: Exclude<keyof typeof changeCalls, 'changes:repositories'>, apart: unknown) => async (e: IpcMainInvokeEvent, folder: unknown, ...args: unknown[]): Promise<unknown> => {
    if (!elsewhere(folder)) return (changeCalls[call] as (...given: unknown[]) => Promise<unknown>)(folder, ...args.map((arg) => arg ?? undefined))
    note(e.sender)
    const answer = await askFar(folder, call, (path) => [path, ...args])
    if (answer.ok) return answer.value
    if (answer.why === 'apart') return apart
    throw new Error(answer.message)
  }
  ipcMain.handle('changes:list', read('changes:list', APART))
  ipcMain.handle('changes:branches', read('changes:branches', []))
  ipcMain.handle('changes:commits', read('changes:commits', []))
  ipcMain.handle('changes:operation', read('changes:operation', null))
  ipcMain.handle('changes:diff', read('changes:diff', null))
  ipcMain.handle('changes:images', read('changes:images', null))
  ipcMain.handle('changes:conflict', read('changes:conflict', null))
  ipcMain.handle('changes:repositories', async (e, folders: unknown) => {
    const asked = Array.isArray(folders) ? folders.slice(0, 50) : []
    const far = asked.filter(elsewhere)
    if (far.length) note(e.sender)
    const there = await Promise.all(far.map(async (folder) => [folder, await farRepositoriesInside(folder)] as const))
    return { ...await repositoriesInside(asked.filter((folder) => !elsewhere(folder))), ...Object.fromEntries(there.filter(([, inside]) => inside.length)) }
  })
  ipcMain.handle('changes:checkout-branches', (_e, folder) => checkoutBranches(folder))
  ipcMain.handle('changes:switch', (_e, folder, name, create, working, confirmed) => switchBranch(folder, name, create, working, confirmed))
  ipcMain.handle('changes:publish-state', (_e, folder, dialog) => changesPublishState(folder, dialog))
  ipcMain.handle('changes:confirm-history', (_e, folder, change, message) => confirmHistoryChange(folder, change, message))
  ipcMain.handle('changes:preview-repository', (_e, folder, revision) => previewChangesRepository(folder, revision))
  ipcMain.handle('changes:publish-repository', (_e, folder, revision, draft) => publishChangesRepository(folder, revision, draft))
  ipcMain.handle('changes:github-repository', (_e, folder) => githubRepositoryOf(folder))
  ipcMain.handle('changes:commit', (_e, folder, revision, message) => commitStagedChanges(folder, revision, message))
  ipcMain.handle('changes:push', (_e, folder, revision) => pushChangesBranch(folder, revision))
  ipcMain.handle('changes:pull', (_e, folder, revision) => pullChangesBranch(folder, revision))
  ipcMain.handle('changes:preview-pr', (_e, folder, revision) => previewChangesPullRequest(folder, revision))
  ipcMain.handle('changes:create-pr', (_e, folder, revision, draft) => publishChangesPullRequest(folder, revision, draft))
  ipcMain.handle('changes:draft-text', (_e, folder, revision, kind, sessionId, base) => draftChangesText(folder, revision, kind, sessionId, base))
  ipcMain.handle('changes:discard', (_e, folder, path, untracked) => discardChangeFile(folder, path, untracked))
  ipcMain.handle('changes:continue', (_e, folder, kind, token, withMarks) => continueGitOperation(folder, kind, token, withMarks))
  ipcMain.handle('changes:abort', (_e, folder, kind, token) => abortGitOperation(folder, kind, token))
  ipcMain.handle('changes:stage', (_e, folder, stage, path, oldPath, withMarks) => stageChangeFile(folder, stage, path, oldPath, withMarks))
  ipcMain.handle('changes:stage-hunk', (_e, folder, scope, path, revision, hunk) => stageDiffHunk(folder, scope, path, revision, hunk))
}
