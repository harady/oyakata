import type { IpcMain } from 'electron'
import { editPullRequest } from '../pullRequestEdit'
import { pullRequestsOverview } from '../pullRequestsOverview'
import { isFar } from '../farFiles'
import { folderBranches } from '../folderBranches'
import { showsElsewhere } from '../farPages'
import { openUrl } from '../outsideApp'
import { answerAutoFixQuestion, autoFixOff, autoFixOn, pullRequestWatches, takeAutoFixQuestion } from '../pullRequestWatching'
import { sessionById } from '../appState'
import { send } from '../mainContext'
import { desktopReviewComments, reviewSuggestion } from '../reviewSuggestion'
import { pullRequestReviewView, submitPullRequestReview } from '../pullRequestReview'
import { changePullRequestState, fixChecksText, githubBudget, githubIssueBody, githubIssues, githubReferences, linkedPullRequests, projectPullRequests, pullRequestActivity, pullRequestCheckLog, pullRequestChecks, pullRequestPage, pullRequestParts, pullRequestReviewActor, pullRequestsOf, pullRequestToTie, resolvedThreads, resolvePullRequestThread, writePullRequestReviewComment } from '../pullRequests'
import { updatePullRequestBranch, autoMergePullRequest, mergePullRequest, pullRequestMergeView, pullRequestReviewers, readyPullRequest, requestPullRequestReviewers } from '../pullRequestMerge'

export function registerPullRequestsIpc(ipcMain: IpcMain): void {
  // Those of every repository together, for the items' page.
  ipcMain.handle('pr:overview', (_e, again: unknown) => pullRequestsOverview(again === true))
  // The pull requests of the sessions' branches (see pullRequests.ts). The page opened is the
  // one the app looked up itself, never an address from the page.
  ipcMain.handle('pr:list', (e, roots: unknown, links: unknown) => {
    const list: unknown[] = Array.isArray(roots) ? roots : []
    // Looked up again when a machine is reached: only then does it say which repository it has.
    if (list.some(isFar)) showsElsewhere(e.sender)
    return pullRequestsOf(list, links)
  })
  ipcMain.handle('pr:folder-branches', (_e, folders: unknown) => folderBranches(folders))
  ipcMain.handle('pr:tie-check', (_e, root: unknown, text: unknown) => pullRequestToTie(root, text))
  // The pull requests sessions are linked to by address, whatever repositories they are in.
  ipcMain.handle('pr:linked', (_e, urls: unknown) => linkedPullRequests(urls))
  // The checks (CI) of sessions' pull requests, and the message asking an agent to fix the failing ones.
  ipcMain.handle('pr:checks', (_e, items: unknown) => pullRequestChecks(items))
  ipcMain.handle('pr:review-comments', (_e, root, number) => desktopReviewComments(root, number))
  ipcMain.handle('pr:suggestion', (_e, ...args: Parameters<typeof reviewSuggestion>) => reviewSuggestion(...args))
  ipcMain.handle('pr:resolved-threads', async (_e, root, number) => {
    const threads = await resolvedThreads(root, number)
    return threads ? Object.fromEntries(threads) : null
  })
  ipcMain.handle('pr:resolve-thread', (_e, root, number, url, comment, resolved, login) => resolvePullRequestThread(root, number, url, comment, resolved, login))
  ipcMain.handle('pr:review-actor', (_e, root, number) => pullRequestReviewActor(root, number))
  ipcMain.handle('pr:review-write', (_e, root, number, request) => writePullRequestReviewComment(root, number, request))
  ipcMain.handle('pr:review-view', (_e, root, number, url) => pullRequestReviewView(root, number, url))
  ipcMain.handle('pr:review-submit', (_e, root, number, url, login, review) => submitPullRequestReview(root, number, url, login, review))
  ipcMain.handle('pr:activity', (_e, root: unknown, number: unknown) => pullRequestActivity(root, number))
  ipcMain.handle('pr:edit', (_e, ...args: Parameters<typeof editPullRequest>) => editPullRequest(...args))
  ipcMain.handle('pr:parts', (_e, root: unknown, number: unknown, part: unknown, since: unknown) => pullRequestParts(root, number, part, since))
  ipcMain.handle('pr:state', (_e, root, branch, confirmedUrl, state, login) => changePullRequestState(root, branch, confirmedUrl, state, login))
  ipcMain.handle('pr:update-branch', (_e, id, root, branch, url, head, base) => {
    const session = typeof id === 'string' ? sessionById(id) : undefined
    const tree = session?.worktree
    if (!tree || session?.archived || tree.root !== root || tree.branch !== branch) {
      return { ok: false, error: 'The branch or its changes changed. Review the current state and try again.' }
    }
    return updatePullRequestBranch(root, branch, url, head, base, tree.path)
  })
  ipcMain.handle('pr:merge-view', (_e, root, branch, confirmedUrl, settled) => pullRequestMergeView(root, branch, confirmedUrl, settled === true))
  ipcMain.handle('pr:merge', (_e, root, branch, confirmedUrl, method, head, login, remove) => mergePullRequest(root, branch, confirmedUrl, method, head, login, remove === true))
  ipcMain.handle('pr:auto-merge', (_e, root, branch, confirmedUrl, method, head, login) => autoMergePullRequest(root, branch, confirmedUrl, method, head, login))
  ipcMain.handle('pr:ready', (_e, root, branch, confirmedUrl, login) => readyPullRequest(root, branch, confirmedUrl, login))
  ipcMain.handle('pr:reviewers', (_e, root, branch, confirmedUrl) => pullRequestReviewers(root, branch, confirmedUrl))
  ipcMain.handle('pr:request-reviewers', (_e, root, branch, confirmedUrl, logins, login) => requestPullRequestReviewers(root, branch, confirmedUrl, logins, login))
  ipcMain.handle('github:issues', (_e, folder) => githubIssues(folder))
  ipcMain.handle('github:issue-body', (_e, folder, url) => githubIssueBody(folder, url))
  ipcMain.handle('github:references', (_e, folder) => githubReferences(folder))
  ipcMain.handle('github:pull-requests', (_e, folder, again) => projectPullRequests(folder, again))
  ipcMain.handle('github:budget', () => githubBudget())
  ipcMain.handle('pr:check-log', (_e, root, number, link) => pullRequestCheckLog(root, number, link))
  ipcMain.handle('pr:fix-checks', (_e, root: unknown, number: unknown, agreed: unknown) => fixChecksText(root, number, agreed))
  // Auto-fix for sessions: kept in the watches of pull requests (see pullRequestWatches.ts).
  ipcMain.handle('auto-fix:on', (_e, sessionId: unknown, root: unknown, number: unknown) => {
    // Every window shows it in its menus, so each is told of a change.
    if (typeof sessionId === 'string' && typeof root === 'string' && typeof number === 'number' && autoFixOn(sessionId, root, number)) send('auto-fix:changed')
  })
  ipcMain.handle('auto-fix:off', (_e, sessionId: unknown) => {
    if (typeof sessionId === 'string' && autoFixOff(sessionId)) send('auto-fix:changed')
  })
  ipcMain.handle('auto-fix:question', () => takeAutoFixQuestion())
  ipcMain.handle('auto-fix:answer', (_e, sessionId: unknown, yes: unknown) => {
    if (typeof sessionId === 'string' && answerAutoFixQuestion(sessionId, yes === true)) send('auto-fix:changed')
  })
  ipcMain.handle('auto-fix:sessions', () => pullRequestWatches()?.sessionIds() ?? [])
  ipcMain.handle('pr:open', (_e, root: unknown, branch: unknown) => {
    const page = pullRequestPage(root, branch)
    if (!page) return false
    // False when it could not be opened (openUrl refuses anything but a web page: see openableUrl.ts).
    return openUrl(page).then(() => true, () => false)
  })
}
