// A link that opens the new session form with a message in it: `oyakata://new?repo=owner/name&prompt=…`.
// Any page can hold one and any program can open one, so all a link can do is put text in a box for the
// person to read. It never starts anything. A folder's path, a model, a permission mode, an agent or an
// account in a link is not read at all, and a claim about who wrote it is not either: whoever made the
// link chose the words. What is read here is checked again by nothing after it, so it is strict: a link
// that is not of this form opens nothing, and says why.

/** The longest message a link may carry, in characters: one that can still be read before starting. */
export const SESSION_LINK_PROMPT_MAX = 5_000
/** Longer than any link of that length can be: a character is at most four bytes, each written as `%XX`. */
const LINK_MAX = SESSION_LINK_PROMPT_MAX * 12 + 1_000

export interface SessionLink {
  prompt: string
  /** The repository on GitHub the message is for, as `owner/name`. */
  repo?: string
  /** Characters that cannot be seen were taken out of the message, which the person is told. */
  cleaned: boolean
}

/** Why a link opens nothing: not a link of this form, no message, one too long, a command, or no repository's name. */
export type SessionLinkProblem = 'link' | 'empty' | 'long' | 'command' | 'repo'

export type SessionLinkRead = { ok: true; link: SessionLink } | { ok: false; reason: SessionLinkProblem }

const REPO = /^([a-z\d](?:[a-z\d-]{0,38}))\/([\w.-]{1,100})$/i

/** `owner/name` as GitHub allows it, without `.git`; null for anything else. */
export function gitHubRepoName(text: string): string | null {
  const m = REPO.exec(text)
  const name = m?.[2]!.replace(/\.git$/i, '')
  return m && name && !/^\.+$/.test(name) ? `${m[1]}/${name}` : null
}

/** Whether two names are of one repository: GitHub tells no upper case from lower case. */
export const sameGitHubRepo = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

// Within an emoji (a family, a heart) these two are part of what is seen.
const EMOJI_PARTS = /(\p{Extended_Pictographic}\p{Emoji_Modifier}?)\u{FE0F}?(?:\u{200D}\p{Extended_Pictographic}\p{Emoji_Modifier}?\u{FE0F}?)*/gu
// Controls, format characters (those that turn the writing direction among them), private and unassigned
// ones, halves of a character, and letters drawn as nothing or as a blank.
const UNSEEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Default_Ignorable_Code_Point}\u{2800}]/gu

/** The message as it will be seen, and whether something that cannot be seen was taken out. */
function seen(text: string): { text: string; cleaned: boolean } {
  const lines = text.replace(/\r\n?|[\u2028\u2029\u0085]/g, '\n')
  let out = ''
  let at = 0
  let cleaned = false
  const add = (part: string) => {
    const kept = part.replace(UNSEEN, (c) => (c === '\n' || c === '\t' ? c : ''))
    if (kept !== part) cleaned = true
    out += kept
  }
  for (const emoji of lines.matchAll(EMOJI_PARTS)) {
    add(lines.slice(at, emoji.index))
    out += emoji[0]
    at = emoji.index + emoji[0].length
  }
  add(lines.slice(at))
  // Empty lines or a long blank could push the rest of the message out of sight.
  return { text: out.replace(/[^\S\n]+$/gm, '').replace(/\n{4,}/g, '\n\n\n').replace(/[^\S\n]{40,}/g, ' ').trim(), cleaned }
}

/** Reads a link as it came from outside the app. */
export function readSessionLink(raw: unknown): SessionLinkRead {
  if (typeof raw !== 'string') return { ok: false, reason: 'link' }
  if (raw.length > LINK_MAX) return { ok: false, reason: 'long' }
  // A browser may add a slash after the host.
  const m = /^oyakata:\/\/new\/?\?([^\s#]*)$/i.exec(raw)
  if (!m) return { ok: false, reason: 'link' }
  const asked = new URLSearchParams(m[1])
  // Given twice, one of them could stay unseen.
  if (asked.getAll('prompt').length > 1 || asked.getAll('repo').length > 1) return { ok: false, reason: 'link' }
  const { text: prompt, cleaned } = seen(asked.get('prompt') ?? '')
  if (!prompt) return { ok: false, reason: 'empty' }
  if ([...prompt].length > SESSION_LINK_PROMPT_MAX) return { ok: false, reason: 'long' }
  // An agent takes these as a command of its own or of the shell, not as words to it.
  if (/^[/!]/.test(prompt)) return { ok: false, reason: 'command' }
  const named = asked.get('repo')
  const repo = named ? gitHubRepoName(named) : undefined
  if (repo === null) return { ok: false, reason: 'repo' }
  return { ok: true, link: { prompt, ...(repo ? { repo } : {}), cleaned } }
}

const isLink = (arg: string): boolean => /^oyakata:/i.test(arg)

/**
 * The arguments the person, or the app itself, started the program with: none when a link is among
 * them. Windows puts a link into a command line as it is, so one with a quotation mark in it can add
 * arguments of its own, such as one that stops the running sessions.
 */
export const argsBesideLink = (args: readonly string[]): readonly string[] => (args.some(isLink) ? args.slice(0, 1) : args)

/**
 * The link among the arguments the system started the app with. It is the last one when the app was
 * started to open it: a link anywhere else, or with others, is not from there.
 */
export function sessionLinkInArgs(args: readonly string[]): string | null {
  const last = args.at(-1)
  return last !== undefined && isLink(last) && args.filter(isLink).length === 1 ? last : null
}

/**
 * The files a message has an agent read as it starts: some agents take `@path` as "put that file in",
 * whoever wrote it. Taken widely, as each agent has its own rule: only an address of mail is left out.
 */
export function filesNamedIn(text: string): string[] {
  const found = [...text.matchAll(/(?<![\p{Script=Latin}\d._%+-])@(?:"[^"\n]+"|'[^'\n]+'|[^\s"'@]+)/gu)].map((m) => m[0])
  return [...new Set(found)]
}
