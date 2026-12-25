// Which of the accounts signed in to gh a repository is asked about with. It is the one gh has active,
// except for a repository that one cannot see and another can: then that other one, for that
// repository only, until the app closes. gh's own choice is never changed. A write is sent as the
// account shown to the person before it (see credentialOf in pullRequestMerge.ts).

export interface GitHubAccount { login: string; active: boolean }

/** The accounts `gh auth status` names on github.com, whether or not each can still sign in. */
export function accountsSignedIn(status: string): GitHubAccount[] {
  const out: GitHubAccount[] = []
  for (const line of status.split(/\r?\n/)) {
    const [, login] = /(?:Logged in|Failed to log in|Timeout trying to log in) to github\.com (?:account|as) ([\w-]{1,100})/i.exec(line) ?? []
    if (login) out.push({ login, active: false })
    else if (out.length && /Active account: true/i.test(line)) out[out.length - 1]!.active = true
  }
  return out
}

/** Whether what gh said of a read is that its account cannot see the repository itself, not something in it. */
export function repositoryNotSeen(args: readonly string[], err: string): boolean {
  if (args[0] === 'pr' || args[0] === 'issue') return /could not resolve to a repository\b/i.test(err)
  const resource = args[0] === 'api' && !args.includes('--method') && !args.includes('--input') ? args.find((a) => a.startsWith('repos/')) : undefined
  return !!resource && resource.split('/').length === 3 && /HTTP 404/.test(err)
}

/** A repository none of them can see is not tried with the others again sooner than this. */
const TRY_AGAIN_MS = 60_000
/** How long a token is used before gh is asked for it again: in memory only. */
const TOKEN_MS = 60_000

export interface GitHubAccountsNeeds {
  /** What `gh auth status` says of github.com. */
  status(): Promise<string>
  /** The token gh has for this account; null when it has none any more. */
  token(login: string): Promise<string | null>
  /** `owner/name` of the repository at this folder; null when it is not on github.com. */
  nameOf(root: string): Promise<string | null | undefined>
  /** gh itself is told by the environment which token to use: there is nothing to choose. */
  fixed(): boolean
  now?(): number
}

export function githubAccounts(needs: GitHubAccountsNeeds) {
  const now = needs.now ?? Date.now
  /** By folder, and by `owner/name` in small letters. */
  const chosen = new Map<string, string>()
  const tokens = new Map<string, { at: number; token: Promise<string | null> }>()
  const triedAt = new Map<string, number>()
  const trying = new Map<string, Promise<boolean>>()

  const tokenOf = (login: string): Promise<string | null> => {
    const had = tokens.get(login)
    if (had && now() - had.at < TOKEN_MS) return had.token
    const token = needs.token(login).catch(() => null)
    tokens.set(login, { at: now(), token })
    return token
  }
  const keep = (keys: string[], login: string | undefined) => {
    for (const key of keys) login ? chosen.set(key, login) : chosen.delete(key)
  }

  async function search(root: string, probe: (token?: string) => Promise<boolean>): Promise<boolean> {
    const used = chosen.get(root)
    const name = (await needs.nameOf(root))?.toLowerCase()
    if (!name) return false
    const keys = [root, name]
    // Found already for another folder of the same repository.
    const known = chosen.get(name)
    if (known && known !== used && await tokenOf(known)) {
      keep(keys, known)
      return true
    }
    for (const { login, active } of accountsSignedIn(await needs.status())) {
      if (used ? login === used : active) continue
      const token = active ? undefined : await tokenOf(login)
      if (token === null || !await probe(token)) continue
      keep(keys, active ? undefined : login)
      return true
    }
    return false
  }

  return {
    /** The account a repository (its folder, or its `owner/name`) is asked about with, when it is not the one gh has active. */
    loginFor: (of: string): string | undefined => needs.fixed() ? undefined : chosen.get(of) ?? chosen.get(of.toLowerCase()),
    /** That account's token. Signed out of since, the repository goes back to gh's own choice. */
    async tokenFor(of: string): Promise<string | undefined> {
      const login = this.loginFor(of)
      if (!login) return undefined
      const token = await tokenOf(login)
      if (token) return token
      tokens.delete(login)
      for (const [key, value] of chosen) if (value === login) chosen.delete(key)
      return undefined
    },
    /**
     * The account in use cannot see the repository at `root`: whether another one can, which is
     * then the one used. `probe` reads the same thing with a token, or with gh's own choice.
     */
    another(root: string, probe: (token?: string) => Promise<boolean>): Promise<boolean> {
      if (needs.fixed()) return Promise.resolve(false)
      const running = trying.get(root)
      if (running) return running
      if (now() - (triedAt.get(root) ?? -Infinity) < TRY_AGAIN_MS) return Promise.resolve(false)
      const search_ = search(root, probe).catch(() => false).then((is) => {
        if (is) triedAt.delete(root)
        else triedAt.set(root, now())
        return is
      }).finally(() => trying.delete(root))
      trying.set(root, search_)
      return search_
    },
  }
}
