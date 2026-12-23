// Reading the options of an `oyakata` command: `--flag value` or `--flag=value` anywhere among the
// words, and after `--` only words. Each command says which flags it takes and how it words a refusal.

/** What a command takes. */
export interface FlagSpec {
  /** Flags that take a value. */
  valued: readonly string[]
  /** Flags that take none, given as the word alone. */
  bare?: readonly string[]
  /** Keys that may be given more than once (their values in order). */
  many?: readonly string[]
  /** Flags counted under another key, as `--to` and `--name` both give a name. */
  key?: Readonly<Record<string, string>>
  /** A flag given again is refused before its value is looked for. */
  twiceFirst?: boolean
  /** A bare flag given with `=` is refused as taking no value, rather than as unknown. */
  bareTakesNoValue?: boolean
}

/** How a command words a refusal, each a whole message. */
export interface FlagWords {
  unknown: (flag: string) => string
  noValue: (flag: string) => string
  /** `key`: the flag, or the key it is counted under (see FlagSpec.key). */
  twice: (key: string, flag: string) => string
  takesNoValue?: (flag: string) => string
}

export interface ReadFlags {
  /** The values given, by key, in order. */
  values: Record<string, string[]>
  /** The bare flags given. */
  flags: Set<string>
  /** The words that are not options. */
  words: string[]
}

/** The options and words of `rest`, or why they cannot be read. */
export function readFlags(rest: readonly string[], spec: FlagSpec, say: FlagWords): ReadFlags | { ok: false; message: string } {
  const values: Record<string, string[]> = {}
  const flags = new Set<string>()
  const words: string[] = []
  const refuse = (message: string) => ({ ok: false as const, message })
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i]!
    // After --, everything is words (ones that start with -- themselves).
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
    const bare = spec.bare?.includes(flag) ?? false
    if (bare && (eq < 0 || spec.bareTakesNoValue)) {
      if (flags.has(flag)) return refuse(say.twice(flag, flag))
      if (eq >= 0) return refuse(say.takesNoValue!(flag))
      flags.add(flag)
      continue
    }
    if (!spec.valued.includes(flag)) return refuse(say.unknown(flag))
    const key = spec.key?.[flag] ?? flag
    const again = values[key] !== undefined && !spec.many?.includes(key)
    if (again && spec.twiceFirst) return refuse(say.twice(key, flag))
    const value = eq >= 0 ? word.slice(eq + 1) : rest[++i]
    if (value === undefined) return refuse(say.noValue(flag))
    if (again) return refuse(say.twice(key, flag))
    ;(values[key] ??= []).push(value)
  }
  return { values, flags, words }
}

/** The first value given of each key (see readFlags). */
export function firstValues(values: Record<string, string[]>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).map(([key, given]) => [key, given[0]!]))
}
