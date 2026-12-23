// `oyakata item`: items from a session's command (see items.ts). Here the words are read; the app's
// main process keeps the items, checks who may change what, and answers.

import type { CliReply } from './cli.ts'
import type { ItemChange } from './items.ts'

export type ItemRequest =
  | { kind: 'item'; action: 'list'; all: boolean; json: boolean }
  | { kind: 'item'; action: 'show'; n: number; json: boolean }
  /** `n` is 0 for `add` (the app numbers it). Links are given as typed: session names or IDs, and addresses. */
  | { kind: 'item'; action: 'change'; n: number; change: ItemChange; links?: string[]; until?: string }

export const ITEM_HELP = [
  '  item add "<title>" [--goal "<what done is>"] [--after <n>] [--link <session|URL>]...',
  '                            Add an item: a piece of work the person cares about, owned by this session;',
  '                            --after: the item it comes after (nothing starts by itself)',
  '  item list [--all] [--json] The open items (--all: the closed ones too)',
  '  item show <n> [--json]    One item, with its question, links and log',
  '  item set <n> --active | --planned | --waiting "<what it waits for>" [--until <when>]',
  '                            Move an item; <when> is a date and time, or 30m, 2h, 3d from now',
  '  item set <n> --after <n>|none  The item it comes after; none for no other',
  '  item ask <n> "<question>" --choice "<choice>" --choice "<choice>"... [--recommend <number>] [--detail "<text>"]',
  '                            Ask the person a question, with 2 to 6 choices; it shows',
  '                            in Your turn, and the answer comes to this session as a message',
  '  item note <n> "<text>"    Add a line to an item\'s log',
  '  item link <n> <session|URL>...  Link sessions or addresses to an item',
  '  item done <n> [--result "<text>"] [--force --reason "<why>"]',
  '  item cancel <n> --reason "<why>"',
]

const refuse = (message: string): CliReply => ({ ok: false, message: `oyakata: ${message}` })

/** The options given, and the words that are not options; a flag with no value takes the next word. */
function readOptions(rest: readonly string[], valued: readonly string[], bare: readonly string[], many: readonly string[] = []):
  { values: Record<string, string[]>; flags: Set<string>; words: string[] } | CliReply {
  const values: Record<string, string[]> = {}
  const flags = new Set<string>()
  const words: string[] = []
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i]!
    if (word === '--') {
      words.push(...rest.slice(i + 1))
      break
    }
    if (!word.startsWith('--')) {
      words.push(word)
      continue
    }
    const eq = word.indexOf('=')
    const flag = eq >= 0 ? word.slice(2, eq) : word.slice(2)
    if (bare.includes(flag) && eq < 0) {
      if (flags.has(flag)) return refuse(`give --${flag} once`)
      flags.add(flag)
      continue
    }
    if (!valued.includes(flag)) return refuse(`unknown option "--${flag}"; see oyakata help`)
    const value = eq >= 0 ? word.slice(eq + 1) : rest[++i]
    if (value === undefined) return refuse(`--${flag} needs a value`)
    if (values[flag] && !many.includes(flag)) return refuse(`give --${flag} once`)
    ;(values[flag] ??= []).push(value)
  }
  return { values, flags, words }
}

function itemNumber(word: string | undefined, action: string): number | CliReply {
  const n = word !== undefined && /^#?\d{1,9}$/.test(word) ? Number(word.replace('#', '')) : NaN
  return n >= 1 ? n : refuse(`give the item's number, as in: oyakata item ${action} 12`)
}

/** The number `--after` gives. */
function afterNumber(word: string): number | CliReply {
  return /^#?[1-9]\d{0,8}$/.test(word) ? Number(word.replace('#', '')) : refuse('--after gives the number of the item it comes after, as in --after 5')
}

/** Reads `oyakata item <args>`. */
export function parseItemCommand(action: string | undefined, rest: readonly string[]): ItemRequest | CliReply {
  if (action === 'list') {
    const read = readOptions(rest, [], ['all', 'json'])
    if ('ok' in read) return read
    if (read.words.length) return refuse('item list takes only --all and --json')
    return { kind: 'item', action: 'list', all: read.flags.has('all'), json: read.flags.has('json') }
  }
  if (action === 'show') {
    const read = readOptions(rest, [], ['json'])
    if ('ok' in read) return read
    if (read.words.length !== 1) return refuse('give one item, as in: oyakata item show 12')
    const n = itemNumber(read.words[0], 'show')
    return typeof n === 'number' ? { kind: 'item', action: 'show', n, json: read.flags.has('json') } : n
  }
  if (action === 'add') {
    const read = readOptions(rest, ['goal', 'after', 'link'], [], ['link'])
    if ('ok' in read) return read
    if (read.words.length !== 1) return refuse('give the title as one quoted text, as in: oyakata item add "Release 1.2" --goal "Published on the site"')
    const after = read.values.after ? afterNumber(read.values.after[0]!) : undefined
    if (typeof after === 'object') return after
    return { kind: 'item', action: 'change', n: 0, change: { kind: 'add', title: read.words[0]!, ...(read.values.goal ? { goal: read.values.goal[0] } : {}), ...(after !== undefined ? { after } : {}) }, ...(read.values.link ? { links: read.values.link } : {}) }
  }
  if (action === 'set') {
    const read = readOptions(rest, ['waiting', 'until', 'after'], ['active', 'planned'])
    if ('ok' in read) return read
    const n = itemNumber(read.words[0], 'set')
    if (typeof n !== 'number') return n
    if (read.words.length !== 1) return refuse(`give the item and one of --active, --planned, --waiting "<what it waits for>" or --after <n>`)
    if (read.values.after) {
      if (read.flags.size || read.values.waiting || read.values.until) return refuse('give --after by itself')
      const word = read.values.after[0]!
      const after = word === 'none' ? null : afterNumber(word)
      return after !== null && typeof after === 'object' ? after : { kind: 'item', action: 'change', n, change: { kind: 'after', after } }
    }
    const chosen = [read.flags.has('active'), read.flags.has('planned'), !!read.values.waiting].filter(Boolean).length
    if (chosen !== 1) return refuse(`give one of --active, --planned, --waiting "<what it waits for>" or --after <n>`)
    if (read.values.until && !read.values.waiting) return refuse('--until goes with --waiting')
    if (read.values.waiting) {
      const until = read.values.until?.[0]
      return { kind: 'item', action: 'change', n, change: { kind: 'set', to: 'waiting', text: read.values.waiting[0]! }, ...(until !== undefined ? { until } : {}) }
    }
    return { kind: 'item', action: 'change', n, change: { kind: 'set', to: read.flags.has('active') ? 'active' : 'planned' } }
  }
  if (action === 'ask') {
    const read = readOptions(rest, ['choice', 'recommend', 'detail'], [], ['choice'])
    if ('ok' in read) return read
    const n = itemNumber(read.words[0], 'ask')
    if (typeof n !== 'number') return n
    if (read.words.length !== 2) return refuse(`give the item and the question as one quoted text, as in: oyakata item ask ${n} "Ship it today?" --choice Yes --choice "Wait for the review"`)
    const choices = read.values.choice ?? []
    let recommended: number | undefined
    if (read.values.recommend) {
      const r = read.values.recommend[0]!
      if (!/^\d{1,2}$/.test(r) || Number(r) < 1) return refuse('--recommend gives the number of a choice, from 1')
      recommended = Number(r) - 1
    }
    return { kind: 'item', action: 'change', n, change: { kind: 'ask', question: read.words[1]!, choices, ...(recommended !== undefined ? { recommended } : {}), ...(read.values.detail ? { detail: read.values.detail[0] } : {}) } }
  }
  if (action === 'note') {
    const n = itemNumber(rest[0], 'note')
    if (typeof n !== 'number') return n
    if (rest.length !== 2) return refuse(`give the item and the note as one quoted text, as in: oyakata item note ${n} "Waiting on the CI fix"`)
    return { kind: 'item', action: 'change', n, change: { kind: 'note', text: rest[1]! } }
  }
  if (action === 'link') {
    const n = itemNumber(rest[0], 'link')
    if (typeof n !== 'number') return n
    const targets = rest.slice(1)
    if (!targets.length || targets.some((t) => !t.trim() || t.startsWith('--'))) return refuse(`give sessions (by name or ID) or addresses, as in: oyakata item link ${n} "Release check" https://example.com/pr/4`)
    return { kind: 'item', action: 'change', n, change: { kind: 'link', sessions: [], urls: [] }, links: targets }
  }
  if (action === 'done') {
    const read = readOptions(rest, ['result', 'reason'], ['force'])
    if ('ok' in read) return read
    const n = itemNumber(read.words[0], 'done')
    if (typeof n !== 'number') return n
    if (read.words.length !== 1) return refuse('give the result with --result "<text>"')
    if (read.flags.has('force') !== !!read.values.reason) return refuse('--force goes with --reason "<why>", and --reason with --force')
    const result = read.values.result?.[0]
    const reason = read.values.reason?.[0]
    return { kind: 'item', action: 'change', n, change: { kind: 'done', ...(result !== undefined ? { result } : {}), ...(reason !== undefined ? { force: { reason } } : {}) } }
  }
  if (action === 'cancel') {
    const read = readOptions(rest, ['reason'], [])
    if ('ok' in read) return read
    const n = itemNumber(read.words[0], 'cancel')
    if (typeof n !== 'number') return n
    if (read.words.length !== 1 || !read.values.reason) return refuse(`say why with --reason, as in: oyakata item cancel ${n} --reason "Not needed after the redesign"`)
    return { kind: 'item', action: 'change', n, change: { kind: 'cancel', reason: read.values.reason[0]! } }
  }
  return refuse('use item add, list, show, set, ask, note, link, done or cancel')
}

/**
 * When `--until` means, from `now`: a date and time (`2026-12-20`, `2026-12-20 15:00`, or ISO 8601;
 * without a time, the start of that day), or a span from now (`30m`, `2h`, `3d`). Local time. Null
 * when it is neither.
 */
export function parseItemUntil(text: string, now: number): number | null {
  const span = /^(\d{1,4})\s*([mhd])$/i.exec(text.trim())
  if (span) {
    const unit = { m: 60_000, h: 3_600_000, d: 86_400_000 }[span[2]!.toLowerCase() as 'm' | 'h' | 'd']
    return now + Number(span[1]) * unit
  }
  const local = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(text.trim())
  if (local) {
    const [, y, mo, d, h, mi] = local
    const at = new Date(Number(y), Number(mo) - 1, Number(d), h ? Number(h) : 0, mi ? Number(mi) : 0)
    return at.getMonth() === Number(mo) - 1 && at.getDate() === Number(d) ? at.getTime() : null
  }
  const iso = Date.parse(text)
  return /^\d{4}-\d{2}-\d{2}T/.test(text.trim()) && Number.isFinite(iso) ? iso : null
}
