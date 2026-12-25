// The repositories on GitHub of folders on other machines. They are asked about with this
// computer's gh, which needs only their name: that is all the other machine is asked for
// (githubName.ts), and it is told nothing of what gh answers.
//
// But that machine may give the name of any repository, also of one only the person here can see. To
// look at a pull request on this screen does no harm. To put what is in it to an agent there does: it
// is then on that machine. So the person is asked first, once for each folder, and again when what is
// to be sent is of another repository. What is asked about is the repository in the pull request's own
// address, as GitHub gave it, not what the machine says.

import { isOnMachine, parsePlace, projectKey, pullRequestRepository } from '@oyakata/core'
import type { RepositoryToAgree } from '../shared/api/pullRequests'
import { isFar } from './farFiles'
import { farGithubName } from './farWorktrees'
import { readInTime, writeFileInPlaceSync } from './fileInPlace'
import { asGithubName } from './githubName'

const FRESH_MS = 60_000
const names = new Map<string, { at: number; name: string | null }>()
const asking = new Map<string, Promise<string | null | undefined>>()

/**
 * `owner/name` of the repository at `root` there; null when it is not on GitHub, undefined when that
 * machine has not said (it is not connected). What it said before goes on for as long as it is not.
 */
export function farRepositoryName(root: string): Promise<string | null | undefined> {
  const known = names.get(root)
  if (known && Date.now() - known.at < FRESH_MS) return Promise.resolve(known.name)
  const running = asking.get(root)
  if (running) return running
  const asked = farGithubName(root)
    .then((said) => {
      const name = asGithubName(said)
      names.set(root, { at: Date.now(), name })
      return name
    }, () => known?.name)
    .finally(() => asking.delete(root))
  asking.set(root, asked)
  return asked
}

/** How long a menu waits for that machine before it opens. */
const MENU_MS = 700

/**
 * As farRepositoryName, for a menu about to open: a machine that gives no answer (cut off without a
 * word, say) must not hold up the entries that need nothing of it. What it said before is taken then,
 * and an answer that comes late is there for the next time.
 */
export function farRepositoryNameSoon(root: string, ms = MENU_MS): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<string | null | undefined>((done) => { timer = setTimeout(() => done(names.get(root)?.name), ms) })
  return Promise.race([farRepositoryName(root), late]).then((name) => name ?? null).finally(() => clearTimeout(timer))
}

let file = ''
/** The repository agreed to for each folder there, by its key. */
let agreed = new Map<string, string>()
/** What is in the file is not what is known here: it could not be read, or not written. */
let differs = false

export function startFarRepositories(at: string): void {
  file = at
  differs = false
  try {
    const raw: unknown = JSON.parse(readInTime(at))
    agreed = new Map(raw && typeof raw === 'object' ? Object.entries(raw).filter((e): e is [string, string] => asGithubName(e[1]) !== null) : [])
  } catch (err) {
    agreed = new Map()
    differs = (err as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}

function keep(): void {
  try {
    // No copy of the one before: nothing taken out may come back.
    writeFileInPlaceSync(file, JSON.stringify(Object.fromEntries(agreed), null, 2), { backup: false })
    differs = false
  } catch {
    differs = true
    // Kept in memory; written with the next change.
  }
}

const keyOf = (root: string): string => projectKey(root, process.platform)

/**
 * What the person must agree to before anything of the pull request at `url` goes to an agent that
 * works at `root`; null when nothing: a folder here, or a repository agreed to already. `yes`: the
 * repository the person just agreed to.
 */
export function repositoryToAgree(root: string, url: string, yes?: unknown): RepositoryToAgree | null {
  if (!isFar(root)) return null
  const of = pullRequestRepository(url)
  const repository = of ? `${of.owner}/${of.name}` : ''
  const before = agreed.get(keyOf(root))
  if (repository && before?.toLowerCase() === repository.toLowerCase()) return null
  if (repository && yes === repository) {
    agreed.set(keyOf(root), repository)
    keep()
    return null
  }
  const place = parsePlace(root)
  return { repository, machine: place?.machine?.name ?? '', path: place?.path ?? root, ...(before ? { before } : {}) }
}

/** Another machine answers to the name of this one (see machineIdentity.ts): nothing agreed to or said before holds. False when the file could not be made to say so. */
export function forgetRepositoriesOn(machine: string): boolean {
  const on = (root: string): boolean => isOnMachine(root, machine)
  for (const root of names.keys()) if (on(root)) names.delete(root)
  const left = [...agreed].filter(([root]) => !on(root))
  if (left.length === agreed.size && !differs) return true
  agreed = new Map(left)
  keep()
  return !differs
}
