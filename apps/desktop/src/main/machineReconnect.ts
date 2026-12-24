// When a connection to another machine is made again by itself, and when it is not. Only the rules:
// what reaches the machine, takes its sessions up and shows how it goes is given to it, so all of it
// can be tried without a machine or a clock.
//
// It never asks the person anything. A machine whose connection may ask is left alone from the start
// (see mayAsk), and one that turns the app away is not tried again till the person does it: trying
// again would not help, and servers shut out those who are refused often.

/** The waits before the first tries, and before every later one. */
export const RECONNECT_WAITS_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const
export const RECONNECT_LATER_MS = 60_000
/** Tried for this long, it is given up till the computer wakes or has a network again, or the person asks. */
export const RECONNECT_FOR_MS = 10 * 60_000
/** A connection that held this long was a good one: when it goes, the waits start over. */
export const RECONNECT_STEADY_MS = 60_000
/** Each wait is up to this much longer, by chance, so that not all come back in the same moment. */
const SPREAD = 0.2

/** `waiting`: for the next try. `given-up`: a wake or a network starts it again. `refused`: only the person does. */
export type ReconnectState = 'connected' | 'waiting' | 'trying' | 'given-up' | 'refused'

/** How a try went. `unreached`: the machine could not be reached, which may pass. `refused`: anything else. */
export type ReconnectAnswer = 'connected' | 'unreached' | 'refused'

export interface ReconnectParts {
  /** One try. It ends by itself, soon enough (a try that hangs may be asking something). */
  attempt(): Promise<ReconnectAnswer>
  /** Told at each change. */
  changed(state: ReconnectState): void
  now(): number
  /** Calls `then` after `ms`; gives what takes it back. */
  later(then: () => void, ms: number): () => void
  /** From 0 to 1. */
  random(): number
}

export interface Reconnect {
  readonly state: ReconnectState
  /** The connection went by itself. */
  lost(): void
  /** It was made another way: by the person, or by a session started there. */
  connected(): void
  /** The computer woke, or has a network again: tried at once, with the time for it starting over. */
  networkBack(): void
  /** The person asks: tried at once, whatever came before. */
  tryNow(): void
  /** No session there needs it any more, or the app quits. */
  stop(): void
}

export function reconnect(parts: ReconnectParts): Reconnect {
  let state: ReconnectState = 'connected'
  let step = 0
  let since = 0
  let connectedAt = parts.now()
  let cancel: (() => void) | null = null
  /** Which try is the one that counts: one stopped or overtaken says nothing. */
  let turn = 0
  let stopped = false
  /** Asked again while a try was under way: one that fails then is followed by a first one. */
  let afresh = false

  const go = (next: ReconnectState): void => {
    if (state === next) return
    state = next
    parts.changed(next)
  }
  const dropTimer = (): void => {
    cancel?.()
    cancel = null
  }
  const startOver = (): void => {
    step = 0
    since = parts.now()
  }
  const wait = (): void => {
    if (parts.now() - since >= RECONNECT_FOR_MS) return go('given-up')
    const ms = RECONNECT_WAITS_MS[step] ?? RECONNECT_LATER_MS
    step++
    go('waiting')
    cancel = parts.later(() => {
      cancel = null
      attempt()
    }, Math.round(ms * (1 + SPREAD * parts.random())))
  }
  const held = (): void => {
    connectedAt = parts.now()
    go('connected')
  }
  const attempt = (): void => {
    dropTimer()
    const mine = ++turn
    afresh = false
    go('trying')
    const answered = (answer: ReconnectAnswer): void => {
      if (mine !== turn || stopped) return
      if (answer === 'connected') return held()
      if (answer === 'refused') return go('refused')
      if (afresh) startOver()
      wait()
    }
    parts.attempt().then(answered, () => answered('refused'))
  }

  return {
    get state() {
      return state
    },
    lost() {
      if (stopped || state !== 'connected') return
      // One that went soon after it was made goes on with the waits it had.
      if (parts.now() - connectedAt >= RECONNECT_STEADY_MS) step = 0
      since = parts.now()
      wait()
    },
    connected() {
      if (stopped) return
      dropTimer()
      turn++
      held()
    },
    networkBack() {
      if (stopped || state === 'connected' || state === 'refused') return
      startOver()
      if (state === 'trying') afresh = true
      else attempt()
    },
    tryNow() {
      if (stopped || state === 'connected') return
      startOver()
      if (state === 'trying') afresh = true
      else attempt()
    },
    stop() {
      stopped = true
      turn++
      dropTimer()
    },
  }
}

/** What ssh says when it was turned away, or would have had to ask: wherever in its words, as a jump host's come first. */
const REFUSED = /permission denied|authentication fail|too many authentication failures|host key verification failed|remote host identification has changed|no matching host key|bad configuration option|passphrase|sign_and_send_pubkey|verification required/i
/** What it says when the machine, or the way to it, is not there just now. */
const UNREACHED = /timed out|timeout, server|connection refused|connection reset|connection closed|connection to \S+ closed|no route to host|network is (?:unreachable|down)|host is (?:unreachable|down)|could not resolve hostname|temporary failure in name resolution|broken pipe|software caused connection abort|connect to host \S+ port \d+/i

/** Whether ssh said that it was turned away, or would have had to ask. */
export const saysRefused = (said: string): boolean => REFUSED.test(said)

/** What became of a try that failed, by all that ssh said. What it does not know is not tried again. */
export function whyUnreached(said: string): 'unreached' | 'refused' {
  if (saysRefused(said)) return 'refused'
  return UNREACHED.test(said) ? 'unreached' : 'refused'
}

/** Why a try was turned away, by all that ssh said, only where its words leave no doubt. */
export function whyRefused(said: string): 'host-key' | 'sign-in' | undefined {
  // First: after a changed key, ssh may also say that it will not sign in with a password.
  if (/remote host identification has changed/i.test(said)) return 'host-key'
  return /: permission denied \([\w,-]+\)|too many authentication failures/i.test(said) ? 'sign-in' : undefined
}

/**
 * What on the way there may ask the person something, or null, by what `ssh -G <machine>` says of it: a command of
 * the person's own that leads there may open a page to sign in, and a key on a device waits to be
 * touched. An agent named for its keys may ask before each use, as those of password managers do.
 * ssh names the usual files of such keys whether or not they are there, so `there` is asked (`~`
 * is the home folder). A jump host is reached by an ssh of its own, which BatchMode does not reach: on Windows
 * it waits, unseen, for a passphrase or a yes, and ends in the words of a machine that is away.
 */
export function mayAsk(settings: string, there: (file: string) => boolean): 'jump' | 'proxy' | 'key' | 'agent' | null {
  for (const line of settings.split(/\r?\n/)) {
    const [, name = '', value = ''] = /^(\S+)\s+(.*)$/.exec(line.trim()) ?? []
    const set = value !== '' && value.toLowerCase() !== 'none'
    switch (name.toLowerCase()) {
      case 'proxycommand':
        if (set) return 'proxy'
        break
      case 'proxyjump':
        if (set) return 'jump'
        break
      case 'identityfile':
        if (/_sk$/i.test(value) && there(value)) return 'key'
        break
      case 'pkcs11provider':
        if (set) return 'key'
        break
      case 'identityagent':
        // SSH_AUTH_SOCK is the word for the usual one.
        if (set && value !== 'SSH_AUTH_SOCK') return 'agent'
    }
  }
  return null
}
