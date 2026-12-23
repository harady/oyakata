// Messages written while the phone is away from the computer. Each waits in a card over the message
// box and goes by itself once the computer is reached, the first written first, if nothing suggests
// that it no longer fits (see the main process's messagesFrom.ts); else its card says why, and the
// person sends it, changes it or takes it out. One stopped holds back those after it.
//
// They go only from the page they were written in. A page closed or opened again puts what waited
// in the message box instead (takeLeftWaiting): it was written for a moment that may have passed.

import { createListeners } from '../listeners.ts'
import type { Delivery, MessageAnswer } from './messagesOnce.ts'

/** Why a card does not go by itself; the first four are the computer's (see WaitedWhy). */
export type StoppedWhy = 'late' | 'other' | 'asking' | 'unknown' | 'older' | 'failed' | 'unsure'

export interface WaitingMessage {
  id: string
  sessionId: string
  text: string
  /** When it was written. */
  at: number
  /** When the phone had last heard from the computer then: what came to the session after that, the person had not seen. */
  seen: number
  /** `asking`: it was sent and the answer was lost, so what became of it is asked first. */
  state: 'waiting' | 'sending' | 'asking' | 'stopped'
  why?: StoppedWhy
  /** The ID it was sent with (see messagesOnce.ts), while its state is `asking`. */
  sentAs?: string
}

interface Parts {
  connected: () => boolean
  /** When the phone last heard from the computer. */
  heardAt: () => number
  /** Whether the app on the computer can say that one may go by itself. */
  can: () => boolean
  /** Asks it that; null when its answer did not come. */
  check: (sessionId: string, ago: number, seen: number) => Promise<{ go: true } | { go: false; why: StoppedWhy } | null>
  send: (sessionId: string, text: string) => Promise<Delivery>
  /** One went: the chat shows it as sent. */
  went: (message: WaitingMessage) => void
  /** One that another page took to its message box went after all. */
  wentElsewhere: (message: WaitingMessage) => void
  load: () => unknown
  save: (all: WaitingMessage[] | null) => void
  now?: () => number
}

const NONE: readonly WaitingMessage[] = []

const newId = (): string => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('')

function readKept(raw: unknown): WaitingMessage[] {
  return (Array.isArray(raw) ? raw : []).filter((m): m is WaitingMessage =>
    !!m && ['id', 'sessionId', 'text'].every((k) => typeof m[k] === 'string') && typeof m.at === 'number')
}

/** What a page closed before had waiting, by session, the first written first; taken, so no other page has it. */
export function takeLeftWaiting(parts: Pick<Parts, 'load' | 'save'>): Map<string, string[]> {
  const left = new Map<string, string[]>()
  for (const m of readKept(parts.load())) left.set(m.sessionId, [...(left.get(m.sessionId) ?? []), m.text])
  if (left.size) parts.save(null)
  return left
}

export class WaitingMessages {
  private readonly parts: Parts
  private readonly now: () => number
  private readonly bySession = new Map<string, readonly WaitingMessage[]>()
  private readonly listeners = createListeners()
  /** Being changed by the person: not sent meanwhile. */
  private readonly changing = new Set<string>()
  private readonly running = new Set<string>()
  /** Those the storage took: one of them gone from it was taken by another page. */
  private readonly stored = new Set<string>()

  constructor(parts: Parts) {
    this.parts = parts
    this.now = parts.now ?? Date.now
  }

  readonly subscribe = this.listeners.subscribe
  readonly tell = this.listeners.tell

  of(sessionId: string): readonly WaitingMessage[] {
    return this.bySession.get(sessionId) ?? NONE
  }

  /** Whether a message written now waits: the computer is away, or others wait before it. */
  waits(sessionId: string): boolean {
    return !this.parts.connected() || this.of(sessionId).length > 0
  }

  /** Adds one, last. `sentAs`: it was sent, and its answer was lost; `unsure`: the computer cannot tell whether it went. */
  add(sessionId: string, text: string, { sentAs, unsure }: { sentAs?: string; unsure?: boolean } = {}): void {
    const at = this.now()
    const state = unsure ? { state: 'stopped', why: 'unsure' } as const : sentAs ? { state: 'asking', sentAs } as const : { state: 'waiting' } as const
    this.set(sessionId, [...this.of(sessionId), { id: newId(), sessionId, text, at, seen: Math.min(at, this.parts.heardAt()), ...state }])
    void this.run(sessionId)
  }

  /** Its words are changed: it is written now, though what the person had not seen is still that. */
  edit(message: WaitingMessage, text: string): boolean {
    const m = this.find(message)
    if (!m || !text.trim() || !this.mayChange(m)) return false
    this.put(m, { text, at: this.now() })
    return true
  }

  drop(message: WaitingMessage): void {
    this.set(message.sessionId, this.of(message.sessionId).filter((m) => m.id !== message.id))
    void this.run(message.sessionId)
  }

  /** Not while it is on its way, or may have arrived. */
  mayChange(m: WaitingMessage): boolean {
    return m.state === 'waiting' || m.state === 'stopped'
  }

  /** Keeps one back while it is changed; the returned function ends that. */
  keepWhileChanging(message: WaitingMessage): () => void {
    this.changing.add(message.id)
    return () => {
      this.changing.delete(message.id)
      void this.run(message.sessionId)
    }
  }

  /** The person sends the first of a session's, whatever stopped it. */
  async sendNow(message: WaitingMessage): Promise<void> {
    const m = this.of(message.sessionId)[0]
    if (m?.id !== message.id || m.state !== 'stopped' || this.running.has(m.sessionId) || !this.parts.connected()) return
    this.running.add(m.sessionId)
    try {
      await this.deliver(m)
    } finally {
      this.running.delete(m.sessionId)
    }
    void this.run(m.sessionId)
  }

  /** The computer is reached, or something changed: what may go goes, each session's in order. */
  runAll(): void {
    for (const sessionId of [...this.bySession.keys()]) void this.run(sessionId)
  }

  /** What became of one whose answer was lost; false when it is none of these. */
  settled(sentAs: string, answer: MessageAnswer): boolean {
    const m = [...this.bySession.values()].flat().find((x) => x.sentAs === sentAs)
    if (!m) return false
    // The conversation has it already: nothing more is shown of it.
    if (answer === 'sent') this.drop(m)
    else {
      this.put(m, answer === 'not' ? { state: 'waiting', sentAs: undefined } : { state: 'stopped', why: 'unsure', sentAs: undefined })
      void this.run(m.sessionId)
    }
    return true
  }

  /** The phone leaves the computer: nothing of these is kept. */
  forget(): void {
    this.bySession.clear()
    this.stored.clear()
    this.parts.save(null)
    this.listeners.tell()
  }

  private async run(sessionId: string): Promise<void> {
    if (this.running.has(sessionId)) return
    this.running.add(sessionId)
    try {
      for (;;) {
        this.letGoOfTaken(sessionId)
        const m = this.of(sessionId)[0]
        if (!m || m.state !== 'waiting' || this.changing.has(m.id) || !this.parts.connected()) return
        if (!this.parts.can()) return this.put(m, { state: 'stopped', why: 'older' })
        const now = this.now()
        const said = await this.parts.check(sessionId, now - m.at, Math.max(0, now - m.seen))
        if (!said) return
        // Changed or taken out while the computer was asked: looked at anew.
        if (this.of(sessionId)[0] !== m || this.changing.has(m.id)) continue
        if (!said.go) return this.put(m, { state: 'stopped', why: said.why })
        if (!(await this.deliver(m))) return
      }
    } finally {
      this.running.delete(sessionId)
    }
  }

  /** Sends one; whether it went, so the next may. */
  private async deliver(m: WaitingMessage): Promise<boolean> {
    this.letGoOfTaken(m.sessionId)
    if (!this.find(m)) return false
    this.put(m, { state: 'sending', why: undefined })
    const { answer, open } = await this.parts.send(m.sessionId, m.text).catch((): Delivery => ({ answer: 'unsure' }))
    this.letGoOfTaken(m.sessionId)
    const still = this.find(m)
    if (answer === 'sent') {
      if (!still) this.parts.wentElsewhere(m)
      else {
        this.parts.went(m)
        this.set(m.sessionId, this.of(m.sessionId).filter((x) => x.id !== m.id))
      }
      return true
    }
    if (!still) return false
    if (answer === 'lost') this.put(still, open ? { state: 'asking', sentAs: open } : this.parts.can() ? { state: 'waiting' } : { state: 'stopped', why: 'unsure' })
    else this.put(still, { state: 'stopped', why: answer === 'unsure' ? 'unsure' : 'failed' })
    return false
  }

  private find(m: WaitingMessage): WaitingMessage | undefined {
    return this.of(m.sessionId).find((x) => x.id === m.id)
  }

  private put(m: WaitingMessage, change: Partial<WaitingMessage>): void {
    this.set(m.sessionId, this.of(m.sessionId).map((x) => (x.id === m.id ? { ...x, ...change } : x)))
  }

  private set(sessionId: string, list: readonly WaitingMessage[]): void {
    const before = this.of(sessionId)
    if (list.length) this.bySession.set(sessionId, list)
    else this.bySession.delete(sessionId)
    // Another page may keep some of its own: only these are changed.
    const kept = readKept(this.parts.load())
    const mine = new Set([...before, ...list].map((m) => m.id))
    const taken = this.taken(kept, before)
    const all = [...kept.filter((m) => !mine.has(m.id)), ...list.filter((m) => !taken.has(m.id))]
    if (all.length || kept.length) this.parts.save(all.length ? all : null)
    const now = new Set(readKept(this.parts.load()).map((m) => m.id))
    for (const m of list) if (now.has(m.id)) this.stored.add(m.id)
    this.listeners.tell()
  }

  private taken(kept: readonly WaitingMessage[], list: readonly WaitingMessage[]): Set<string> {
    const there = new Set(kept.map((m) => m.id))
    return new Set(list.filter((m) => this.stored.has(m.id) && !there.has(m.id)).map((m) => m.id))
  }

  /** Another page opened since and put these in the message box: they are its, and do not go from here. */
  private letGoOfTaken(sessionId: string): void {
    const list = this.of(sessionId)
    const taken = this.taken(readKept(this.parts.load()), list)
    if (taken.size) this.set(sessionId, list.filter((m) => !taken.has(m.id)))
  }
}
