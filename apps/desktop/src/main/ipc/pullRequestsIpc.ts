import type { IpcMain } from 'electron'
import { openUrl } from '../outsideApp'
import { changePullRequestState, fixChecksText, githubBudget, githubIssues, listPullRequestReviewComments, pullRequestActivity, pullRequestCheckLog, pullRequestChecks, pullRequestPage, pullRequestReviewActor, pullRequestsOf, writePullRequestReviewComment } from '../pullRequests'

export function registerPullRequestsIpc(ipcMain: IpcMain): void {
  // The pull requests of the sessions' branches (see pullRequests.ts). The page opened is the
  // one the app looked up itself, never an address from the page.
  ipcMain.handle('pr:list', (_e, roots: unknown) => pullRequestsOf(Array.isArray(roots) ? roots : []))
  // The checks (CI) of sessions' pull requests, and the message asking an agent to fix the failing ones.
  ipcMain.handle('pr:checks', (_e, items: unknown) => pullRequestChecks(items))
  ipcMain.handle('pr:review-comments', (_e, root, number) => listPullRequestReviewComments(root, number))
  ipcMain.handle('pr:review-actor', (_e, root, number) => pullRequestReviewActor(root, number))
  ipcMain.handle('pr:review-write', (_e, root, number, request) => writePullRequestReviewComment(root, number, request))
  ipcMain.handle('pr:activity', (_e, root: unknown, number: unknown) => pullRequestActivity(root, number))
  ipcMain.handle('pr:state', (_e, root, branch, confirmedUrl, state) => changePullRequestState(root, branch, confirmedUrl, state))
  ipcMain.handle('github:issues', (_e, folder) => githubIssues(folder))
  ipcMain.handle('github:budget', () => githubBudget())
  ipcMain.handle('pr:check-log', (_e, root, number, link) => pullRequestCheckLog(root, number, link))
  ipcMain.handle('pr:fix-checks', (_e, root: unknown, number: unknown) => fixChecksText(root, number))
  ipcMain.handle('pr:open', (_e, root: unknown, branch: unknown) => {
    const page = pullRequestPage(root, branch)
    if (!page) return false
    // False when it could not be opened (openUrl refuses anything but a web page: see openableUrl.ts).
    return openUrl(page).then(() => true, () => false)
  })
}
