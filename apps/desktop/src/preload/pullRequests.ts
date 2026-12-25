// The part of the bridge (see index.ts) that is about pull requests and issues on GitHub.

import { ipcRenderer } from 'electron'
import type { PullRequestsApi } from '../shared/api'

export const pullRequestsApi: PullRequestsApi = {
  pullRequests: (roots, links) => ipcRenderer.invoke('pr:list', roots, links),
  folderBranches: (folders) => ipcRenderer.invoke('pr:folder-branches', folders),
  checkPullRequestToTie: (root, text) => ipcRenderer.invoke('pr:tie-check', root, text),
  pullRequestsOverview: (again) => ipcRenderer.invoke('pr:overview', again),
  linkedPullRequests: (urls) => ipcRenderer.invoke('pr:linked', urls),
  pullRequestChecks: (items) => ipcRenderer.invoke('pr:checks', items),
  resolvedPullRequestThreads: (root, number) => ipcRenderer.invoke('pr:resolved-threads', root, number),
  resolvePullRequestThread: (root, number, url, comment, resolved, login) => ipcRenderer.invoke('pr:resolve-thread', root, number, url, comment, resolved, login),
  listPullRequestReviewComments: (root, number) => ipcRenderer.invoke('pr:review-comments', root, number),
  reviewSuggestion: (root, number, key, part, apply) => ipcRenderer.invoke('pr:suggestion', root, number, key, part, apply),
  pullRequestReviewActor: (root, number) => ipcRenderer.invoke('pr:review-actor', root, number),
  writePullRequestReviewComment: (root, number, request) => ipcRenderer.invoke('pr:review-write', root, number, request),
  pullRequestReviewView: (root, number, url) => ipcRenderer.invoke('pr:review-view', root, number, url),
  submitPullRequestReview: (root, number, url, login, review) => ipcRenderer.invoke('pr:review-submit', root, number, url, login, review),
  pullRequestActivity: (root, number) => ipcRenderer.invoke('pr:activity', root, number),
  editPullRequest: (root, number, before, title, body) => ipcRenderer.invoke('pr:edit', root, number, before, title, body),
  pullRequestParts: (root, number, part, since) => ipcRenderer.invoke('pr:parts', root, number, part, since),
  changePullRequestState: (root, branch, confirmedUrl, state, login) => ipcRenderer.invoke('pr:state', root, branch, confirmedUrl, state, login),
  updatePullBranch: (...args) => ipcRenderer.invoke('pr:update-branch', ...args),
  pullRequestMergeView: (root, branch, confirmedUrl, settled) => ipcRenderer.invoke('pr:merge-view', root, branch, confirmedUrl, settled),
  mergePullRequest: (root, branch, confirmedUrl, method, head, login, remove) => ipcRenderer.invoke('pr:merge', root, branch, confirmedUrl, method, head, login, remove),
  autoMergePullRequest: (root, branch, confirmedUrl, method, head, login) => ipcRenderer.invoke('pr:auto-merge', root, branch, confirmedUrl, method, head, login),
  readyPullRequest: (root, branch, confirmedUrl, login) => ipcRenderer.invoke('pr:ready', root, branch, confirmedUrl, login),
  pullRequestReviewers: (root, branch, confirmedUrl) => ipcRenderer.invoke('pr:reviewers', root, branch, confirmedUrl),
  requestPullRequestReviewers: (root, branch, confirmedUrl, logins, login) => ipcRenderer.invoke('pr:request-reviewers', root, branch, confirmedUrl, logins, login),
  githubIssues: (folder) => ipcRenderer.invoke('github:issues', folder),
  githubIssueBody: (folder, url) => ipcRenderer.invoke('github:issue-body', folder, url),
  githubReferences: (folder) => ipcRenderer.invoke('github:references', folder),
  projectPullRequests: (folder, again) => ipcRenderer.invoke('github:pull-requests', folder, again),
  githubBudget: () => ipcRenderer.invoke('github:budget'),
  pullRequestCheckLog: (root, number, link) => ipcRenderer.invoke('pr:check-log', root, number, link),
  fixChecksText: (root, number, agreed) => ipcRenderer.invoke('pr:fix-checks', root, number, agreed),
  autoFixOn: (sessionId, root, number) => ipcRenderer.invoke('auto-fix:on', sessionId, root, number),
  autoFixOff: (sessionId) => ipcRenderer.invoke('auto-fix:off', sessionId),
  autoFixSessions: () => ipcRenderer.invoke('auto-fix:sessions'),
  onAutoFixChanged: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('auto-fix:changed', handler)
    return () => ipcRenderer.removeListener('auto-fix:changed', handler)
  },
  takeAutoFixQuestion: () => ipcRenderer.invoke('auto-fix:question'),
  answerAutoFixQuestion: (sessionId, yes) => ipcRenderer.invoke('auto-fix:answer', sessionId, yes),
  onAutoFixQuestion: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('auto-fix:asks', handler)
    return () => ipcRenderer.removeListener('auto-fix:asks', handler)
  },
  openPullRequest: (root, branch) => ipcRenderer.invoke('pr:open', root, branch),
}
