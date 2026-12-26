// More than one account of the same agent. An agent's CLI keeps its sign-in, settings and
// conversations in one folder, which a variable can name; an account is a name for such a folder.
// The app only starts the CLI with that variable set: the person signs in with the CLI itself, and
// the app never reads, copies or swaps a sign-in.

import type { AppState, Session } from './index.ts'
import { isHere } from './place.ts'
import { permissionFolderKey, REMEMBERED_FOLDERS_MAX, type AppSettings } from './settings.ts'
import { vendorAbilities } from './vendorAbilities.ts'
import type { VendorId } from './vendors.ts'
import { isFolderIn, projectFolder, WORKTREES_DIR } from './worktrees.ts'

/** The agents that can have more accounts: the variable that names each one's folder is in vendorAbilities.ts. */
const ACCOUNT_VENDORS = ['claude', 'codex'] as const
export type AccountVendor = (typeof ACCOUNT_VENDORS)[number]

/** An account beside the CLI's usual one: its name here and the folder its CLI keeps everything in. */
export interface VendorAccount {
  name: string
  folder: string
}

export const ACCOUNTS_MAX = 8
const NAME_MAX = 40

export function hasAccounts(vendor: VendorId): vendor is AccountVendor {
  return ACCOUNT_VENDORS.some((v) => v === vendor)
}

/** One spelling of a folder, to compare two. Case counts except on a Windows path. */
export function accountKey(folder: string): string {
  const path = folder.replace(/\\/g, '/').replace(/\/+$/, '')
  return /^[a-z]:/i.test(path) ? path.toLowerCase() : path
}

export function sameAccountFolder(a: string | undefined, b: string | undefined): boolean {
  return a === undefined || b === undefined ? a === b : accountKey(a) === accountKey(b)
}

/** What stands for an account where its folder is not told (the phone's page): the same for as long as it is that folder, whatever its name. */
export function accountMark(account: VendorAccount): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57]
  for (const char of accountKey(account.folder)) {
    const code = char.codePointAt(0)!
    a = Math.imul(a ^ code, 2654435761)
    b = Math.imul(b ^ code, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return [a, b].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('')
}

/** An account as saved or typed, if usable: a name, and the full path of a folder on this computer. */
export function cleanAccount(value: unknown): VendorAccount | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { name, folder } = value as { name?: unknown; folder?: unknown }
  if (typeof name !== 'string' || typeof folder !== 'string') return undefined
  const cleanName = name.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, NAME_MAX).trim()
  const path = folder.trim()
  // Not a drive or the root itself, nor a folder on another computer (`\\server\share`).
  if (!cleanName || path.length > 1024 || /[\p{Cc}]/u.test(path) || !/^([a-z]:[\\/]|\/)[^\\/]/i.test(path)) return undefined
  return { name: cleanName, folder: path }
}

/** A list of accounts with only the usable ones, each folder and each name once. */
export function cleanAccounts(value: unknown): VendorAccount[] {
  const out: VendorAccount[] = []
  if (!Array.isArray(value)) return out
  for (const raw of value.slice(0, 100)) {
    const account = cleanAccount(raw)
    if (account && !out.some((a) => a.name === account.name || sameAccountFolder(a.folder, account.folder))) out.push(account)
    if (out.length === ACCOUNTS_MAX) break
  }
  return out
}

/** The accounts of an agent beside its usual one, from the settings. */
export function vendorAccounts(settings: AppSettings | undefined, vendor: VendorId): readonly VendorAccount[] {
  return hasAccounts(vendor) ? (settings?.accounts?.[vendor] ?? []) : []
}

/** How a command's answer names the account an agent starts with in a folder: nothing when it has only one, or when the machine there has its own. */
export function accountSaid(settings: AppSettings | undefined, vendor: VendorId, account: VendorAccount | undefined, cwd: string): string | undefined {
  if (!isHere(cwd)) return undefined
  return account ? `account ${account.name}` : vendorAccounts(settings, vendor).length ? 'default account' : undefined
}

/** The account whose folder this is, by its name in the settings, else by the folder's own name. */
export function accountOfFolder(settings: AppSettings | undefined, vendor: VendorId, folder: string | undefined): VendorAccount | undefined {
  if (!folder || !hasAccounts(vendor)) return undefined
  return vendorAccounts(settings, vendor).find((a) => sameAccountFolder(a.folder, folder)) ?? cleanAccount({ name: folder.split(/[\\/]/).filter(Boolean).at(-1) ?? '', folder })
}

/** Sets an agent's accounts. Sessions started with one removed keep it. */
export function setVendorAccounts(state: AppState, vendor: AccountVendor, list: readonly VendorAccount[]): AppState {
  const accounts = { ...state.settings?.accounts }
  const clean = cleanAccounts(list)
  if (clean.length) accounts[vendor] = clean
  else delete accounts[vendor]
  const settings: AppSettings = { ...state.settings, accounts }
  if (!Object.keys(accounts).length) delete settings.accounts
  return { ...state, settings }
}

/** The account last chosen for an agent, whatever the folder, while it is still in the settings. */
export function lastAccount(settings: AppSettings | undefined, vendor: VendorId): VendorAccount | undefined {
  if (!hasAccounts(vendor)) return undefined
  const folder = settings?.lastAccounts?.[vendor]
  return folder === undefined ? undefined : vendorAccounts(settings, vendor).find((a) => sameAccountFolder(a.folder, folder))
}

/** The project a folder is of: a worktree is of the repository it was made from. */
function projectKey(state: AppState, cwd: string): string {
  const worktree = state.sessions.find((s) => s.worktree && isFolderIn(cwd, s.worktree.path))?.worktree
  const key = permissionFolderKey(worktree ? projectFolder({ cwd, worktree }) : cwd)
  // One no session runs in yet, where worktrees usually go.
  const inside = key.indexOf(`/${WORKTREES_DIR}/`)
  return inside > 0 ? key.slice(0, inside) : key
}

/**
 * The account last chosen for an agent in the folder's project: null is the usual one. Undefined when
 * none was chosen there yet, or the one that was is no longer in the settings.
 */
export function projectAccount(state: AppState, vendor: VendorId, cwd: string): VendorAccount | null | undefined {
  if (!cwd || !isHere(cwd) || !hasAccounts(vendor)) return undefined
  const folder = state.settings?.rememberedAccounts?.[projectKey(state, cwd)]?.[vendor]
  if (folder === undefined) return undefined
  return folder === '' ? null : vendorAccounts(state.settings, vendor).find((a) => sameAccountFolder(a.folder, folder))
}

/**
 * The account of an agent started for a session (`by`), as with `oyakata session new`: its own for the same
 * agent, so work kept on one is not moved to another; else the one last chosen in the folder's project.
 */
export function accountStartedBy(state: AppState, by: Pick<Session, 'vendor' | 'account'>, vendor: VendorId, folder: string): VendorAccount | undefined {
  if (!isHere(folder) || !hasAccounts(vendor)) return undefined
  return by.vendor === vendor ? by.account : (projectAccount(state, vendor, folder) ?? undefined)
}

/**
 * The account of a conversation that comes back from another machine to a folder here: the one it had
 * before it left; where that is not known or is no longer in the settings, the one last chosen in the
 * folder's project.
 */
export function accountComingBack(state: AppState, { vendor, movedFrom }: Pick<Session, 'vendor' | 'movedFrom'>, folder: string): VendorAccount | undefined {
  if (!isHere(folder) || !hasAccounts(vendor)) return undefined
  const had = movedFrom?.account
  if (had === null) return undefined
  return (had && vendorAccounts(state.settings, vendor).find((a) => sameAccountFolder(a.folder, had.folder))) ?? projectAccount(state, vendor, folder) ?? undefined
}

/** The account the New session page offers in a folder: its project's, else the last one chosen anywhere. None on another machine, which has its own. */
export function offeredAccount(state: AppState, vendor: VendorId, cwd: string): VendorAccount | undefined {
  if (!isHere(cwd)) return undefined
  const own = projectAccount(state, vendor, cwd)
  return own === undefined ? lastAccount(state.settings, vendor) : (own ?? undefined)
}

/** Remembers the account a session was started with from the New session page (none: the usual one), for its folder's project and as the last one. One started on another machine says nothing of the accounts here. */
export function rememberAccount(state: AppState, vendor: VendorId, account: VendorAccount | undefined, cwd: string): AppState {
  if (!isHere(cwd)) return state
  return rememberLastAccount(rememberProjectAccount(state, vendor, account, cwd), vendor, account)
}

function rememberProjectAccount(state: AppState, vendor: VendorId, account: VendorAccount | undefined, cwd: string): AppState {
  if (!cwd || !isHere(cwd) || !hasAccounts(vendor)) return state
  const all = { ...state.settings?.rememberedAccounts }
  const key = projectKey(state, cwd)
  const before = all[key]
  // With no other account to choose there is nothing to tell apart.
  if (!account && before?.[vendor] === undefined && !vendorAccounts(state.settings, vendor).length) return state
  const folder = account?.folder ?? ''
  if (before?.[vendor] === folder && Object.keys(all).at(-1) === key) return state
  // Newest last; the oldest folders go first.
  delete all[key]
  all[key] = { ...before, [vendor]: folder }
  return { ...state, settings: { ...state.settings, rememberedAccounts: Object.fromEntries(Object.entries(all).slice(-REMEMBERED_FOLDERS_MAX)) } }
}

function rememberLastAccount(state: AppState, vendor: VendorId, account: VendorAccount | undefined): AppState {
  if (!hasAccounts(vendor) || state.settings?.lastAccounts?.[vendor] === account?.folder) return state
  const lastAccounts = { ...state.settings?.lastAccounts }
  if (account) lastAccounts[vendor] = account.folder
  else delete lastAccounts[vendor]
  const settings: AppSettings = { ...state.settings, lastAccounts }
  if (!Object.keys(lastAccounts).length) delete settings.lastAccounts
  return { ...state, settings }
}

/** The variable that points an agent's CLI at an account's folder; nothing for its usual one. */
export function accountEnv(vendor: VendorId, folder: string | undefined): Record<string, string> {
  const name = hasAccounts(vendor) ? vendorAbilities(vendor)?.home.env : undefined
  return folder && name ? { [name]: folder } : {}
}

/** The variables that name an account's folder: one set for a session wins over the one the app itself was started with. */
export const ACCOUNT_ENV_NAMES: readonly string[] = ACCOUNT_VENDORS.map((v) => vendorAbilities(v)?.home.env ?? '').filter(Boolean)

/** Every account's folder, in the settings or of a session: where conversations may be besides the usual folders. */
export function accountFolders(state: { settings?: AppSettings; sessions: readonly Pick<Session, 'vendor' | 'account'>[] } | null): Record<AccountVendor, string[]> {
  const out: Record<AccountVendor, string[]> = { claude: [], codex: [] }
  const add = (vendor: AccountVendor, folder: string) => {
    if (!out[vendor].some((f) => sameAccountFolder(f, folder))) out[vendor].push(folder)
  }
  for (const vendor of ACCOUNT_VENDORS) for (const a of vendorAccounts(state?.settings, vendor)) add(vendor, a.folder)
  for (const s of state?.sessions ?? []) if (s.account && hasAccounts(s.vendor)) add(s.vendor, s.account.folder)
  return out
}
