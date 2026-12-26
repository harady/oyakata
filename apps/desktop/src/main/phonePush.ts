// A phone's push of what a session's folder has committed: the same command as Push on the computer,
// one commit to one branch of origin, never forced. The person is shown it first, and it goes only
// while it is still that (the same stamp). Nothing here opens a sign-in, and Git's own words, which
// can hold paths or secrets, are not sent to the phone.

import { basename, isAbsolute } from 'node:path'
import { PHONE_PUSH_MAX, phonePathHidden, type MobilePush, type MobilePushArrived, type MobilePushResult } from '@oyakata/core'
import { folderOk, gitIn, repoOf, type Repo } from './changes'
import { aheadOf, changesPushProgress, hash, inCheckout, originHas, positionOf, pushTip, SHORT_WRITE_MS, snapshot } from './changePublish'
import { repositoryTrusted } from './folderTrust'
import { ownFiltersBeforeTrust } from './repoFilters'
import { submodulesToPush } from './submodulesToPush'

type Snapshot = NonNullable<Awaited<ReturnType<typeof snapshot>>>

const stampOf = (state: Snapshot): string => hash('phone-push', state.revision).slice(0, 20)

/** What each push from a phone was of, to say later whether it arrived though the branch has moved on. The latest last. */
const sent = new Map<string, { branch: string; oid: string; origin: string }>()
const SENT_KEPT = 50
const sentKey = (repo: Repo, stamp: string): string => `${repo.gitDir}\n${stamp}`

/** A folder not trusted yet whose changes are not all shown offers no push. */
export async function trustedRepo(folder: string | undefined): Promise<Repo | null> {
  const repo = folderOk(folder) ? await repoOf(folder) : null
  return repo && !(await ownFiltersBeforeTrust(repo.top)) ? repo : null
}

/** How many commits of a session's folder are not on origin, for the line that offers to push them; `noOrigin` when there is no address to push to. */
export async function phoneUnsent(folder: string | undefined): Promise<{ unsent?: number; noOrigin?: true }> {
  const repo = await trustedRepo(folder)
  const state = repo && (await snapshot(repo))
  if (!repo || !state?.head.oid) return {}
  if (!state.origin) return { noOrigin: true }
  return { unsent: (await aheadOf(repo, state.head)).ahead }
}

/** Whether a file in what would be pushed looks like a secret. What another branch of origin has already is not looked at again. */
async function holdsSecret(repo: Repo, oid: string): Promise<boolean | 'unread'> {
  // Of a merge, only what it changed itself: the rest is in the commits it brings.
  const names = await gitIn(repo, ['log', '--no-show-signature', '--no-color', '-c', '--no-renames', '--name-only', '--format=', '-z', oid, '--not', '--remotes=origin', '--'])
  if (!names.ok || names.partial) return 'unread'
  return names.out.split('\0').some((path) => phonePathHidden(path.replace(/^\n+/, '')))
}

async function pushOf(repo: Repo, state: Snapshot): Promise<MobilePush | null> {
  const { head, origin } = state
  const where = head.oid && origin ? await positionOf(repo, head) : null
  if (!where?.ahead || !origin) return null
  const tracking = `refs/remotes/origin/${head.branch}`
  const known = (await gitIn(repo, ['show-ref', '--verify', '--quiet', tracking])).ok
  const range = known ? [head.oid, `^${tracking}`] : [head.oid, '--not', '--remotes=origin']
  const log = await gitIn(repo, ['log', '--no-show-signature', '--no-color', `--max-count=${PHONE_PUSH_MAX}`, '--format=%h%x00%s', ...range, '--'])
  if (!log.ok) return null
  const commits = log.out.split(/\r?\n/).filter(Boolean).map((line) => {
    const [id = '', subject = ''] = line.split('\0')
    return { id, subject: subject.slice(0, 200) }
  })
  const secret = where.behind || where.ahead > PHONE_PUSH_MAX ? false : await holdsSecret(repo, head.oid)
  const why = where.behind ? 'diverged' : where.ahead > PHONE_PUSH_MAX || secret === 'unread' ? 'many' : secret ? 'secret' : undefined
  // A folder of the computer is named, not where it is.
  const to = origin.github ?? (isAbsolute(origin.display) ? basename(origin.display) : origin.display)
  const submodules = why ? [] : await submodulesToPush(repo, head.oid)
  return { to, branch: head.branch, commits, isDefault: where.isDefault, stamp: stampOf(state), ...(submodules.length ? { submodules } : {}), ...(why ? { why } : {}) }
}

/** What a push would send, to be looked at first; null when there is nothing to push or nowhere to. */
export async function phonePush(folder: string | undefined): Promise<MobilePush | null | 'none'> {
  const repo = await trustedRepo(folder)
  const state = repo && (await snapshot(repo))
  const push = state ? await pushOf(repo, state) : null
  if (push || !state?.head.oid || !state.origin) return push
  // Nothing to push, once Git says so: it may only not have been read.
  const left = await gitIn(repo!, ['rev-list', '--count', state.head.oid, '--not', '--remotes=origin', '--'])
  return left.ok && left.out.trim() === '0' ? 'none' : null
}

/** Pushes what the person was shown, if it is still that. */
export async function pushFromPhone(folder: string | undefined, stamp: string): Promise<MobilePushResult> {
  const at = folderOk(folder) ? await repoOf(folder) : null
  // Answered on the computer (see folderTrustAsk.tsx); then it is pressed here again.
  if (!at) return { ok: false, why: 'changed' }
  if (!(await repositoryTrusted(at.top))) return { ok: false, why: 'untrusted' }
  const done = await inCheckout(folder, async (repo): Promise<MobilePushResult> => {
    const state = await snapshot(repo)
    if (!state?.origin || !state.head.oid || stampOf(state) !== stamp) return { ok: false, why: 'changed' }
    const push = await pushOf(repo, state)
    // Nothing left to push: it was pushed since, on the computer or by a press whose answer was lost.
    if (!push) return (await originHas(repo, state.head.branch, state.head.oid)) === 'there' ? { ok: true } : { ok: false, why: 'changed' }
    if (push.why) return { ok: false, why: push.why }
    sent.set(sentKey(repo, stamp), { branch: state.head.branch, oid: state.head.oid, origin: state.origin.raw })
    if (sent.size > SENT_KEPT) sent.delete(sent.keys().next().value!)
    const pushed = await pushTip(repo, state.head, undefined, SHORT_WRITE_MS)
    if (pushed.ok) return { ok: true, ...(pushed.url ? { url: pushed.url } : {}) }
    if (pushed.why === 'diverged') return { ok: false, why: 'diverged' }
    // Cut off, or refused by Git: origin says which it is.
    const arrived = await originHas(repo, state.head.branch, state.head.oid)
    if (arrived === 'there') return { ok: true }
    return { ok: false, why: pushed.why === 'stopped' && arrived === 'unknown' ? 'unsure' : 'git' }
  })
  return 'why' in done || done.ok ? done : { ok: false, why: 'busy' }
}

/** Whether a push whose answer the phone did not get is on origin, as origin says now. */
export async function phonePushArrived(folder: string | undefined, stamp: string): Promise<MobilePushArrived> {
  const repo = await trustedRepo(folder)
  if (!repo || (await changesPushProgress(folder))) return 'unknown'
  const state = await snapshot(repo)
  // After the app started again there is no record: the folder as it is tells, when it is still what was shown.
  const was = sent.get(sentKey(repo, stamp)) ??
    (state?.origin && state.head.oid && stampOf(state) === stamp ? { ...state.head, origin: state.origin.raw } : undefined)
  if (!was || state?.origin?.raw !== was.origin) return 'unknown'
  return originHas(repo, was.branch, was.oid)
}
