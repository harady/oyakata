// API keys in what a person is about to send to an agent, so that they can be told before it goes.
// Only shapes a vendor's keys are known by: its prefix and a long part after it. A commit's hash,
// an ID or a password is not found, and a key of a vendor not listed here is not either: a line
// that shows for ordinary text would soon be read past.

export interface ApiKeyInText {
  /** What the key begins with, as its vendor begins every one ("sk-ant-"): safe to show. */
  prefix: string
  at: number
  length: number
}

const KEY = new RegExp(
  `(?<![A-Za-z0-9_-])(?:${[
    'sk-ant-[a-z0-9]{1,20}-[A-Za-z0-9_-]{40,}', // Anthropic
    'sk-or-v1-[0-9a-f]{40,}', // OpenRouter
    'sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{40,}', // OpenAI
    'sk-[A-Za-z0-9]{32,}', // OpenAI, the older form
    'gh[pousr]_[A-Za-z0-9]{36,}', // GitHub
    'github_pat_[A-Za-z0-9_]{60,}', // GitHub, fine-grained
    'AIza[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])', // Google
    'AKIA[A-Z0-9]{16}(?![A-Za-z0-9])', // AWS
    '[sr]k_live_[A-Za-z0-9]{24,}', // Stripe
    'npm_[A-Za-z0-9]{36}(?![A-Za-z0-9])', // npm
    'xox[baprs]-[0-9]{6,}-[A-Za-z0-9-]{20,}', // Slack
  ].join('|')})`,
  'g',
)
const PREFIX = /^(?:sk-ant-|sk-or-|sk-(?:proj|svcacct|admin)-|sk-|gh[pousr]_|github_pat_|AIza|AKIA|[sr]k_live_|npm_|xox[baprs]-)/
/** A variable a build puts in the page for everyone to read: what it holds is no secret. */
const PUBLIC_VARIABLE = /(?:^|[^A-Za-z0-9_])(?:VITE|NEXT_PUBLIC|NUXT_PUBLIC|EXPO_PUBLIC|REACT_APP|VUE_APP|GATSBY|PUBLIC)_\w*["']?\s*[:=]\s*["'`]?$/

/** A key written as an example: one character over and over, or the word itself. */
function isSample(rest: string): boolean {
  return /(.)\1{5}/.test(rest) || /example/i.test(rest) || new Set(rest).size < 8
}

/** The API keys in `text`, in the order they are written. */
export function apiKeysIn(text: string): ApiKeyInText[] {
  const found: ApiKeyInText[] = []
  for (const m of text.matchAll(KEY)) {
    const prefix = PREFIX.exec(m[0])![0]
    if (isSample(m[0].slice(prefix.length)) || PUBLIC_VARIABLE.test(text.slice(Math.max(0, m.index - 100), m.index))) continue
    found.push({ prefix, at: m.index, length: m[0].length })
  }
  return found
}

/** `text` with its API keys taken out (`instead` in the place of each), and the rest as it was. */
export function withoutApiKeys(text: string, instead = ''): string {
  let rest = ''
  let from = 0
  for (const { at, length } of apiKeysIn(text)) {
    rest += text.slice(from, at) + instead
    from = at + length
  }
  return rest + text.slice(from)
}
