// The pull request of a session's branch, as the GitHub CLI reports it
// (`gh pr list --state all --json headRefName,number,state,isDraft,url,updatedAt`),
// so the session list can say whether its work is in review, merged or closed.

import { ownerInAddress, type BranchOwner } from './branchOwners.ts'

export type PullRequestState = 'open' | 'draft' | 'merged' | 'closed'

export interface PullRequest {
  number: number
  state: PullRequestState
  /** Its page on the web. */
  url: string
  title?: string
  /** What the reviewers have decided of an open one; absent while none has (or when GitHub says nothing). */
  review?: 'approved' | 'changes'
  /** How an open one will be merged by GitHub once its checks and reviews allow (auto-merge); absent when it is not waiting to. */
  autoMerge?: MergeMethod
  /** Known to come from the copy of the repository that git pushes this branch to here, not from someone else's branch of that name. */
  own?: true
}

/** The fields asked of `gh pr list`. */
export const PULL_REQUEST_FIELDS = 'headRefName,number,state,isDraft,url,updatedAt,title,reviewDecision,autoMergeRequest,headRepositoryOwner,headRefOid'

/**
 * Each branch's pull request, from `gh pr list` output: one that is still open (or a draft)
 * before any closed one, then the most recently updated. Anything that cannot be read is
 * left out; a page that is not on the web (not https) is never kept. `ownerOf` says whose a branch
 * here is (see branchOwners.ts): one from the branch of that name of someone else is left out, and one
 * known to be of the branch here comes before all others. When no remote here goes by the name the
 * repository has now, the names here are old and leave none out.
 */
export function parsePullRequests(json: string, ownerOf?: (branch: string) => BranchOwner): Record<string, PullRequest> {
  const best: Record<string, PullRequest & { updatedAt: number }> = {}
  for (const { branch, pr: read, owner, head } of readPullRequests(json)) {
    const here = ownerOf?.(branch)
    const own = !!here && (here.pullRequest ? here.pullRequest === read.number : (!!owner && here.to === owner) || here.at.includes(head))
    const namesAreOld = !here?.known.includes(ownerInAddress(read.url.replace(/\/pull\/\d+$/, '')) ?? '')
    if (here && !own && (here.pullRequest || (owner && here.maybe.length && !here.maybe.includes(owner) && !namesAreOld))) continue
    const pr = own ? { ...read, own: true as const } : read
    const seen = best[branch]
    const live = (s: PullRequestState) => s === 'open' || s === 'draft'
    if (seen && (!!seen.own !== !!pr.own ? seen.own : live(seen.state) !== live(pr.state) ? live(seen.state) : seen.updatedAt >= pr.updatedAt)) continue
    best[branch] = pr
  }
  return Object.fromEntries(Object.entries(best).map(([branch, { updatedAt: _at, ...pr }]) => [branch, pr]))
}

/** How long one just noted is kept while the repository's list does not have it yet. */
export const NOTED_KEPT_MS = 2 * 60_000

/**
 * `byBranch`, with the pull requests just noted (made or found here) that the list does not have
 * yet: GitHub can leave one out of the list for a moment after it is made. One the list has had, or
 * kept long enough, is taken out of `noted`, and from then the list alone says.
 */
export function keepNoted(byBranch: Record<string, PullRequest>, listed: Record<number, PullRequest>,
  noted: Map<string, { pr: PullRequest; at: number }>, now: number): Record<string, PullRequest> {
  const kept = { ...byBranch }
  for (const [branch, { pr, at }] of noted) {
    if (listed[pr.number] || now - at >= NOTED_KEPT_MS) noted.delete(branch)
    else kept[branch] = pr
  }
  return kept
}

/** Each pull request of that output by its number, whatever its branch (the one a person tied to a session by hand). */
export function parsePullRequestNumbers(json: string): Record<number, PullRequest> {
  return Object.fromEntries(readPullRequests(json).map(({ pr: { updatedAt: _at, ...pr } }) => [pr.number, pr]))
}

/** The pull requests in `gh pr list` output (or one `gh pr view` object, in a list), as far as each can be read. */
function readPullRequests(json: string): { branch: string; owner: string; head: string; pr: PullRequest & { updatedAt: number } }[] {
  let list: unknown
  try {
    list = JSON.parse(json)
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  const titleOf = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 200) : '')
  const read: { branch: string; owner: string; head: string; pr: PullRequest & { updatedAt: number } }[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const branch = typeof o.headRefName === 'string' ? o.headRefName : ''
    const url = typeof o.url === 'string' && /^https:\/\/[^\s]+$/.test(o.url) ? o.url : ''
    const number = typeof o.number === 'number' && Number.isInteger(o.number) && o.number > 0 ? o.number : 0
    const raw = typeof o.state === 'string' ? o.state.toUpperCase() : ''
    const state: PullRequestState | null = raw === 'OPEN' ? (o.isDraft === true ? 'draft' : 'open') : raw === 'MERGED' ? 'merged' : raw === 'CLOSED' ? 'closed' : null
    if (!branch || !url || !number || !state) continue
    const updatedAt = typeof o.updatedAt === 'string' ? Date.parse(o.updatedAt) || 0 : 0
    const title = titleOf(o.title)
    // Only an open one is still being reviewed; GitHub's REVIEW_REQUIRED (or no rule) says nothing yet.
    const decision = typeof o.reviewDecision === 'string' ? o.reviewDecision.toUpperCase() : ''
    const review = state === 'open' || state === 'draft' ? (decision === 'APPROVED' ? 'approved' : decision === 'CHANGES_REQUESTED' ? 'changes' : undefined) : undefined
    const asked = (o.autoMergeRequest as { mergeMethod?: unknown } | null | undefined)?.mergeMethod
    const autoMerge = state === 'open' || state === 'draft' ? mergeMethodOf(asked) : undefined
    const login = (o.headRepositoryOwner as { login?: unknown } | null | undefined)?.login
    read.push({ branch, owner: typeof login === 'string' ? login.toLowerCase() : '', head: typeof o.headRefOid === 'string' ? o.headRefOid : '', pr: { number, state, url, updatedAt, ...(title ? { title } : {}), ...(review ? { review } : {}), ...(autoMerge ? { autoMerge } : {}) } })
  }
  return read
}

/**
 * The pull request a person names to work on: "#42", "42", its page's address, or the command
 * that checks it out (`gh pr checkout 42`). Its number, and the repository an address names
 * (`owner/name`, in small letters). Null for anything else.
 */
export function pullRequestAsked(text: unknown): { number: number; repo?: string } | null {
  if (typeof text !== 'string') return null
  const t = text.trim()
  const number = (s: string) => {
    const n = Number(s)
    return Number.isInteger(n) && n > 0 && n < 10_000_000 ? n : null
  }
  const plain = /^#?(\d{1,7})$/.exec(t) ?? /^gh\s+pr\s+checkout\s+#?(\d{1,7})(?:\s|$)/.exec(t)
  if (plain) {
    const n = number(plain[1]!)
    return n ? { number: n } : null
  }
  const page = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d{1,7})(?:[/?#]\S*)?$/i.exec(t)
  if (page) {
    const n = number(page[2]!)
    return n ? { number: n, repo: page[1]!.toLowerCase() } : null
  }
  return null
}

/** A pull request to work on, as `gh pr view` gives it. */
export interface PullRequestToWorkOn {
  number: number
  title: string
  state: PullRequestState
  url: string
  /** Its branch, as named in the repository it comes from. */
  branch: string
  /** It comes from another repository (a fork): its branch is not on this one's remote. */
  fork: boolean
  /** The repository it is in (`owner/name`, in small letters), from its page's address. */
  repo: string
  /** Who opened it: their GitHub login. */
  author?: string
  /** Its latest commit. */
  head?: string
}

/** The fields asked of `gh pr view`. */
export const PULL_REQUEST_VIEW_FIELDS = 'number,title,state,isDraft,url,headRefName,headRefOid,isCrossRepository,author'

/** A pull request from `gh pr view` output; null when it cannot be read as one. */
export function parsePullRequestView(json: string): PullRequestToWorkOn | null {
  let o: unknown
  try {
    o = JSON.parse(json)
  } catch {
    return null
  }
  if (!o || typeof o !== 'object') return null
  const v = o as Record<string, unknown>
  const number = typeof v.number === 'number' && Number.isInteger(v.number) && v.number > 0 ? v.number : 0
  const page = typeof v.url === 'string' ? /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\d+$/i.exec(v.url) : null
  const branch = typeof v.headRefName === 'string' && /^[\w./-]{1,200}$/.test(v.headRefName) && !v.headRefName.includes('..') ? v.headRefName : ''
  const raw = typeof v.state === 'string' ? v.state.toUpperCase() : ''
  const state: PullRequestState | null = raw === 'OPEN' ? (v.isDraft === true ? 'draft' : 'open') : raw === 'MERGED' ? 'merged' : raw === 'CLOSED' ? 'closed' : null
  if (!number || !page || !branch || !state) return null
  const title = typeof v.title === 'string' ? v.title.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 200) : ''
  const login = (v.author as { login?: unknown } | null | undefined)?.login
  const author = typeof login === 'string' && isGitHubLogin(login.replace(/^app\/|\[bot\]$/g, '')) ? { author: login } : {}
  return { number, title, state, url: v.url as string, branch, fork: v.isCrossRepository === true, repo: page[1]!.toLowerCase(), ...author, ...(typeof v.headRefOid === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v.headRefOid) ? { head: v.headRefOid } : {}) }
}

export type GitHubReadError = 'missing-cli' | 'authentication' | 'forbidden' | 'not-found' | 'rate-limited' | 'unreachable' | 'failed'

/** A 403 can mean a rate limit, authentication or missing access. Read its message first. */
export function gitHubReadError(message: string, code?: string | number, killed?: boolean): GitHubReadError {
  if (code === 'ENOENT') return 'missing-cli'
  if (/rate limit|secondary rate|abuse detection|HTTP 429/i.test(message)) return 'rate-limited'
  if (/auth login|not logged in|bad credentials|authentication|HTTP 401/i.test(message)) return 'authentication'
  if (/HTTP 403|forbidden|resource not accessible/i.test(message)) return 'forbidden'
  if (/HTTP 404|could not resolve to a (?:pullrequest|repository)\b|no pull requests? found/i.test(message)) return 'not-found'
  if (killed || /timeout|timed out|no such host|connection (?:refused|reset)|actively refused|network is unreachable|error connecting to|check your internet connection/i.test(message)) return 'unreachable'
  return 'failed'
}

export type GitHubBudgetKind = 'core' | 'graphql' | 'search'
export interface GitHubBudgetRow {
  kind: GitHubBudgetKind
  remaining: number
  limit: number
  reset: number
}

function jsonRecord(json: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(json) as unknown
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
  } catch {
    return null
  }
}

export function parseGitHubBudget(json: string): GitHubBudgetRow[] {
  const resources = jsonRecord(json)?.resources as Partial<Record<GitHubBudgetKind, Partial<GitHubBudgetRow>>> | undefined
  return (['core', 'graphql', 'search'] as const).flatMap((kind): GitHubBudgetRow[] => {
    const { remaining, limit, reset } = resources?.[kind] ?? {}
    if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 0 ||
        typeof remaining !== 'number' || !Number.isSafeInteger(remaining) || remaining < 0 || remaining > limit ||
        typeof reset !== 'number' || !Number.isSafeInteger(reset) || reset < 0) return []
    return [{ kind, remaining, limit, reset }]
  })
}

export interface PullRequestActivityRow {
  author: string
  body: string
  at: string
  state: string
}

export interface PullRequestActivity {
  /** The pull request's own description, when it has one. */
  description?: string
  comments: PullRequestActivityRow[]
  reviews: PullRequestActivityRow[]
  /** GitHub's number of the newest comment; 0 when there is none. */
  lastComment: number
}

const ACTIVITY_LIMIT = 30
const ACTIVITY_BODY_LIMIT = 10_000
/** As long as GitHub lets one be. */
const DESCRIPTION_LIMIT = 65_536

/** The latest activity on the same host and repository as the pull request already found by gh. */
export function pullRequestActivityArgs(pr: PullRequest): string[] | null {
  let url: URL
  try { url = new URL(pr.url) } catch { return null }
  const path = /^\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)\/?$/.exec(url.pathname)
  if (url.protocol !== 'https:' || url.username || url.password || !path || Number(path[3]) !== pr.number) return null
  const query = 'query($owner:String!,$repo:String!,$number:Int!,$limit:Int!) { viewer { login } repository(owner:$owner,name:$repo) { pullRequest(number:$number) {' +
    ' id url title viewerCanUpdate body comments(last:$limit) { nodes { databaseId author { login } body createdAt } }' +
    ' reviews(last:$limit) { nodes { author { login } body submittedAt state } }' +
    ' } } }'
  // Old entries never cross the network. Trim each returned body in gh too, before stdout reaches the app.
  const rows = `map(.body |= (. // "" | .[:${ACTIVITY_BODY_LIMIT}]))`
  const select = `.data.viewer.login as $login | .data.repository.pullRequest | {id, url, title, viewerCanUpdate, login: $login, description: (.body // "" | .[:${DESCRIPTION_LIMIT}]), comments: (.comments.nodes | ${rows}), reviews: (.reviews.nodes | ${rows})}`
  return ['api', 'graphql', '--hostname', url.hostname, '-f', `query=${query}`,
    '-f', `owner=${path[1]}`, '-f', `repo=${path[2]}`, '-F', `number=${pr.number}`, '-F', `limit=${ACTIVITY_LIMIT}`, '--jq', select]
}

/** The latest comments and reviews from gh. Bodies stay plain text and are bounded for display. */
export function parsePullRequestActivity(json: string): PullRequestActivity | null {
  const data = jsonRecord(json)
  if (!data || !Array.isArray(data.comments) || !Array.isArray(data.reviews)) return null
  const rows = (list: unknown[], review: boolean) => list.slice(-ACTIVITY_LIMIT).reverse().flatMap((value): PullRequestActivityRow[] => {
    if (!value || typeof value !== 'object') return []
    const item = value as Record<string, unknown>
    const body = typeof item.body === 'string' ? item.body.trim().slice(0, ACTIVITY_BODY_LIMIT) : ''
    const state = review && typeof item.state === 'string' ? item.state : ''
    // A review of nothing but comments on lines, or an answer to one, has no words of its own: they show with their lines.
    if (!body && (!state || state === 'COMMENTED')) return []
    const actor = item.author as { login?: unknown } | null
    const at = review ? item.submittedAt : item.createdAt
    return [{ author: typeof actor?.login === 'string' ? actor.login.slice(0, 100) : '', body,
      at: typeof at === 'string' && Number.isFinite(Date.parse(at)) ? at : '', state: state.slice(0, 40) }]
  })
  const description = typeof data.description === 'string' ? data.description.trim().slice(0, DESCRIPTION_LIMIT) : ''
  const ids = data.comments.map((c) => (c as { databaseId?: unknown } | null)?.databaseId).filter((id): id is number => Number.isSafeInteger(id))
  return { ...(description ? { description } : {}), comments: rows(data.comments, false), reviews: rows(data.reviews, true), lastComment: Math.max(0, ...ids) }
}

/** How a pull request can be merged, as GitHub names them. */
export type MergeMethod = 'squash' | 'merge' | 'rebase'
/** The order of the choices offered in the merge dialog. */
export const MERGE_METHODS: readonly MergeMethod[] = ['squash', 'merge', 'rebase']

/**
 * The ways a repository lets its pull requests be merged (from `GET /repos/{repo}`). GitHub
 * tells them only to people who may push; when it says nothing, all are offered and GitHub
 * refuses a way it does not allow.
 */
export function allowedMergeMethods(repo: unknown): MergeMethod[] {
  const r = (repo && typeof repo === 'object' ? repo : {}) as Record<string, unknown>
  const allows: Record<MergeMethod, unknown> = { squash: r.allow_squash_merge, merge: r.allow_merge_commit, rebase: r.allow_rebase_merge }
  if (MERGE_METHODS.every((m) => typeof allows[m] !== 'boolean')) return [...MERGE_METHODS]
  return MERGE_METHODS.filter((m) => allows[m] === true)
}

/** A merge method as GitHub writes it, in REST (`squash`) or GraphQL (`SQUASH`); undefined for anything else. */
export function mergeMethodOf(text: unknown): MergeMethod | undefined {
  const method = typeof text === 'string' ? text.toLowerCase() : ''
  return MERGE_METHODS.find((m) => m === method)
}

/** What keeps a pull request from being merged now. */
export type MergeBlocker = 'closed' | 'draft' | 'conflicts' | 'blocked' | 'checking'

export interface PullRequestToMerge {
  title: string
  /** The commit the person saw: the merge is refused if the branch moved since. */
  head: string
  /** The branch it goes into, and the one it comes from. */
  base?: string
  branch?: string
  /** Who opened it. */
  author?: string
  methods: MergeMethod[]
  /** Merged already (`blocker` is then `closed`). */
  merged?: true
  blocker?: MergeBlocker
  /** It can be merged, but a check failed. */
  failing: boolean
  /** It can be merged, but the base branch has moved on. */
  behind: boolean
  /**
   * Whether its repository lets GitHub merge a pull request by itself once checks and reviews
   * allow (auto-merge); undefined when GitHub does not say (it says only to people who may push).
   */
  autoMergeAllowed?: boolean
  /** Auto-merge is on: how it will be merged, and who turned it on. */
  autoMerge?: { method: MergeMethod; by: string }
  /** Its GraphQL id, which turning auto-merge on or off names; absent if GitHub gave none. */
  node?: string
}

/** Whether auto-merge can be turned on now: only while GitHub holds it back for checks or reviews. */
export function canAutoMerge(merge: PullRequestToMerge): boolean {
  return merge.blocker === 'blocked' && !merge.autoMerge && merge.autoMergeAllowed !== false && !!merge.node
}

/** A pull request (`GET /repos/{repo}/pulls/{number}`) as it stands for merging, or null if it is not that one. */
export function pullRequestToMerge(pull: unknown, repo: unknown, number: number): PullRequestToMerge | null {
  if (!pull || typeof pull !== 'object') return null
  const p = pull as { number?: unknown; state?: unknown; merged?: unknown; draft?: unknown; title?: unknown; mergeable_state?: unknown; head?: { sha?: unknown; ref?: unknown }; base?: { ref?: unknown }; user?: { login?: unknown } | null;
    node_id?: unknown; auto_merge?: { merge_method?: unknown; enabled_by?: { login?: unknown } } | null }
  const head = p.head?.sha
  if (p.number !== number || typeof head !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head)) return null
  const state = typeof p.mergeable_state === 'string' ? p.mergeable_state : 'unknown'
  const blocker: MergeBlocker | undefined = p.state !== 'open' || p.merged === true ? 'closed'
    : p.draft === true ? 'draft'
    : state === 'dirty' ? 'conflicts'
    : state === 'blocked' ? 'blocked'
    : state === 'unknown' ? 'checking'
    : undefined
  return {
    title: typeof p.title === 'string' ? p.title.slice(0, 256) : '',
    head, ...(typeof p.base?.ref === 'string' ? { base: p.base.ref } : {}), ...(typeof p.head?.ref === 'string' ? { branch: p.head.ref } : {}), ...(typeof p.user?.login === 'string' ? { author: p.user.login } : {}),
    methods: allowedMergeMethods(repo), ...(p.merged === true ? { merged: true as const } : {}), ...(blocker ? { blocker } : {}),
    failing: state === 'unstable', behind: state === 'behind',
    ...autoMergeOf(p, repo),
  }
}

function autoMergeOf(p: { node_id?: unknown; auto_merge?: { merge_method?: unknown; enabled_by?: { login?: unknown } } | null }, repo: unknown):
  Pick<PullRequestToMerge, 'autoMergeAllowed' | 'autoMerge' | 'node'> {
  const allowed = (repo && typeof repo === 'object' ? (repo as { allow_auto_merge?: unknown }).allow_auto_merge : undefined)
  const method = mergeMethodOf(p.auto_merge?.merge_method)
  const by = p.auto_merge?.enabled_by?.login
  const node = typeof p.node_id === 'string' && /^[A-Za-z0-9_=-]{1,200}$/.test(p.node_id) ? p.node_id : undefined
  return {
    ...(typeof allowed === 'boolean' ? { autoMergeAllowed: allowed } : {}),
    ...(method ? { autoMerge: { method, by: isGitHubLogin(by) ? by : '' } } : {}),
    ...(node ? { node } : {}),
  }
}

/** A GitHub user name, as one can be asked for a review. */
export function isGitHubLogin(text: unknown): text is string {
  return typeof text === 'string' && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(text)
}

/**
 * Who has been asked to review (`GET …/requested_reviewers`) and who else could be (the
 * repository's assignable people, `GET …/assignees`), leaving out the author, who cannot be.
 */
export function reviewerChoices(requested: unknown, assignees: unknown, author: string): { requested: string[]; candidates: string[] } {
  const logins = (list: unknown) => Array.isArray(list)
    ? [...new Set(list.map((u) => (u as { login?: unknown } | null)?.login).filter(isGitHubLogin))]
    : []
  const notAuthor = (login: string) => login.toLowerCase() !== author.toLowerCase()
  const asked = logins((requested as { users?: unknown } | null)?.users).filter(notAuthor)
  const askedKeys = new Set(asked.map((l) => l.toLowerCase()))
  const candidates = logins(assignees).filter((l) => notAuthor(l) && !askedKeys.has(l.toLowerCase()))
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
  return { requested: asked, candidates }
}

/** A commit of a pull request (`GET …/pulls/{number}/commits`). */
export interface PullRequestCommit {
  sha: string
  /** The first line of its message. */
  headline: string
  author: string
  /** When it was made (ISO), or '' when GitHub gave none. */
  at: string
}

/** A pull request's commits, oldest first as GitHub lists them; anything that cannot be read is left out. */
export function parsePullRequestCommits(list: unknown): PullRequestCommit[] {
  if (!Array.isArray(list)) return []
  return list.flatMap((item) => {
    const c = (item && typeof item === 'object' ? item : {}) as { sha?: unknown; author?: { login?: unknown } | null;
      commit?: { message?: unknown; author?: { name?: unknown; date?: unknown } } }
    if (typeof c.sha !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(c.sha)) return []
    const message = typeof c.commit?.message === 'string' ? c.commit.message : ''
    const login = c.author?.login
    const name = c.commit?.author?.name
    const at = c.commit?.author?.date
    return [{
      sha: c.sha,
      headline: (message.split('\n')[0] ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 300),
      author: isGitHubLogin(login) ? login : typeof name === 'string' ? name.slice(0, 100) : '',
      at: typeof at === 'string' && Number.isFinite(Date.parse(at)) ? at : '',
    }]
  })
}

export type PullRequestFileStatus = 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'changed' | 'unchanged'

/** A file a pull request changes (`GET …/pulls/{number}/files`). */
export interface PullRequestFile {
  path: string
  /** Its path before a rename. */
  oldPath?: string
  status: PullRequestFileStatus
  added: number
  removed: number
  /** Git's name of its content, for a file without `patch`: whether it is still the same. */
  blob?: string
  /** Its changed lines as a unified diff's parts (`@@ … @@`); absent for a binary file, or one too large to show here. */
  patch?: string
}

const FILE_STATUSES: readonly PullRequestFileStatus[] = ['added', 'removed', 'modified', 'renamed', 'copied', 'changed', 'unchanged']
/** A file's diff longer than this is not kept: its page on GitHub shows it. */
export const PULL_REQUEST_PATCH_LIMIT = 200_000

/** The files a pull request changes, as GitHub lists them; anything that cannot be read is left out. */
export function parsePullRequestFiles(list: unknown): PullRequestFile[] {
  if (!Array.isArray(list)) return []
  const count = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : 0)
  return list.flatMap((item) => {
    const f = (item && typeof item === 'object' ? item : {}) as { filename?: unknown; previous_filename?: unknown; status?: unknown;
      additions?: unknown; deletions?: unknown; patch?: unknown; sha?: unknown }
    if (typeof f.filename !== 'string' || !f.filename || f.filename.length > 4096) return []
    const status = FILE_STATUSES.find((s) => s === f.status) ?? 'modified'
    const patch = typeof f.patch === 'string' && f.patch.length <= PULL_REQUEST_PATCH_LIMIT ? f.patch : undefined
    const oldPath = typeof f.previous_filename === 'string' && f.previous_filename && f.previous_filename.length <= 4096 ? f.previous_filename : undefined
    return [{
      path: f.filename, ...(oldPath ? { oldPath } : {}),
      status, added: count(f.additions), removed: count(f.deletions),
      ...(patch !== undefined ? { patch } : typeof f.sha === 'string' && /^[0-9a-f]{40,64}$/.test(f.sha) ? { blob: f.sha } : {}),
    }]
  })
}

/**
 * GitHub's comparison of two commits of a pull request: the files changed after the first. `rewritten`: the
 * first is no longer behind the second, so the comparison starts elsewhere and its files are left out.
 * `merged`: another branch was merged in between, or there are too many commits to tell.
 */
export function parseCommitsBetween(answer: unknown): { files: PullRequestFile[]; rewritten: boolean; merged: boolean } | null {
  const a = (answer && typeof answer === 'object' ? answer : {}) as { status?: unknown; files?: unknown; commits?: unknown; total_commits?: unknown }
  if (typeof a.status !== 'string') return null
  if (a.status !== 'ahead' && a.status !== 'identical') return { files: [], rewritten: true, merged: false }
  if (!Array.isArray(a.files)) return null
  const commits = Array.isArray(a.commits) ? (a.commits as ({ parents?: unknown } | null)[]) : []
  const merged = commits.length !== a.total_commits || commits.some((c) => Array.isArray(c?.parents) && c.parents.length > 1)
  return { files: parsePullRequestFiles(a.files), rewritten: false, merged }
}
