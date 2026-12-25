// A message from the phone goes to its session once, though the connection is lost before the
// computer's answer. Each has an ID: with no answer, the computer is asked by it what became of the
// message, at once and again when it is reached (see the main process's phoneMessagesOnce.ts).

/** What the computer said of a message; `lost`: it could not be asked, or its answer did not come. */
export type MessageAnswer = 'sent' | 'not' | 'unsure' | 'lost'

/** A message whose answer did not come. */
export interface OpenMessage {
  id: string
  sessionId: string
  text: string
  photos: string[]
  at: number
}

/** How sending one went; `open`: its ID, when it was sent and what became of it is still to be asked. */
export interface Delivery {
  answer: MessageAnswer
  open?: string
}

interface Parts {
  /** Whether the app on the computer remembers messages by their IDs. */
  can: () => boolean
  /** Sends one; `id` only when the app remembers it. `read`: since when the reply it answers has waited (see core's MobileAct). */
  send: (sessionId: string, text: string, photos: string[], id?: string, read?: number) => Promise<MessageAnswer>
  /** Asks what became of one written `ago` ms ago. */
  settle: (message: OpenMessage, ago: number) => Promise<MessageAnswer>
  load: () => unknown
  save: (open: OpenMessage[]) => void
  /** What became of one whose answer was lost, told later than `send` could; whether a card waits for it (see waitingMessages.ts). */
  settled: (message: OpenMessage, answer: MessageAnswer) => boolean
  /** One given back to the message box had gone after all. */
  arrived: (message: OpenMessage) => void
  now?: () => number
}

/** With the answer lost, how long the person waits for the computer to be asked before the message is given back. */
export const ASK_AT_ONCE_MS = 2_000
/** The most kept to be asked about: past it, the first are let go. */
const OPEN_MOST = 20

export const newId = (): string => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')

function readOpen(raw: unknown): OpenMessage[] {
  return (Array.isArray(raw) ? raw : []).filter((m): m is OpenMessage =>
    !!m && ['id', 'sessionId', 'text'].every((k) => typeof m[k] === 'string') && typeof m.at === 'number' && Array.isArray(m.photos)).slice(-OPEN_MOST)
}

export class MessagesOnce {
  private readonly parts: Parts
  private readonly now: () => number
  private open: OpenMessage[] | null = null
  private readonly asking = new Map<string, Promise<MessageAnswer>>()

  constructor(parts: Parts) {
    this.parts = parts
    this.now = parts.now ?? Date.now
  }

  /** Sends a message; whether it went. One that did not, or that no answer came of, is for the caller to give back. */
  async send(sessionId: string, text: string, photos: string[] = [], read?: number): Promise<boolean> {
    return (await this.deliver(sessionId, text, photos, read)).answer === 'sent'
  }

  /** The same, told apart: `lost` with no `open`, it was not sent, or cannot be asked about. */
  async deliver(sessionId: string, text: string, photos: string[] = [], read?: number): Promise<Delivery> {
    if (!this.parts.can()) return { answer: await this.parts.send(sessionId, text, photos, undefined, read) }
    // What became of those before it here is known first: the same words again may be one that went.
    for (const before of this.list().filter((m) => m.sessionId === sessionId)) {
      const answer = await this.ask(before)
      if (answer === 'lost') return { answer }
      this.drop(before)
      // Held by a card of its own: this one is another message.
      if (this.parts.settled(before, answer)) continue
      if (answer === 'sent' && before.text === text && before.photos.join() === photos.join()) return { answer }
    }
    const message: OpenMessage = { id: newId(), sessionId, text, photos, at: this.now() }
    const answer = await this.parts.send(sessionId, text, photos, message.id, read)
    if (answer !== 'lost') return { answer }
    this.keep([...this.list(), message].slice(-OPEN_MOST))
    const asked = this.ask(message)
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<'late'>((r) => (timer = setTimeout(() => r('late'), ASK_AT_ONCE_MS)))
    const soon = await Promise.race([asked, late])
    clearTimeout(timer)
    if (soon === 'late') {
      // Given back meanwhile; an answer still to come is taken as one asked for later.
      void asked.then((then) => this.done(message, then))
      return { answer: 'lost', open: message.id }
    }
    if (soon === 'lost') return { answer: soon, open: message.id }
    this.drop(message)
    return { answer: soon }
  }

  /** The computer is reached: it is asked about those still open. */
  async reached(): Promise<void> {
    if (!this.parts.can()) return
    for (const message of this.list()) {
      const answer = await this.ask(message)
      if (answer === 'lost') return
      this.done(message, answer)
    }
  }

  /** The phone leaves the computer: nothing of its messages is kept, nor asked about. */
  forget(): void {
    this.keep([])
  }

  private done(message: OpenMessage, answer: MessageAnswer): void {
    if (answer === 'lost' || !this.drop(message)) return
    if (!this.parts.settled(message, answer) && answer === 'sent') this.parts.arrived(message)
  }

  /** One question at a time about each message. */
  private ask(message: OpenMessage): Promise<MessageAnswer> {
    const asking = this.asking.get(message.id)
    if (asking) return asking
    const asked = this.parts.settle(message, Math.max(0, this.now() - message.at)).finally(() => this.asking.delete(message.id))
    this.asking.set(message.id, asked)
    return asked
  }

  private list(): OpenMessage[] {
    return (this.open ??= readOpen(this.parts.load()))
  }

  private keep(open: OpenMessage[]): void {
    this.open = open
    this.parts.save(open)
  }

  /** Lets go of one; false when it was already. */
  private drop(message: OpenMessage): boolean {
    const left = this.list().filter((m) => m.id !== message.id)
    if (left.length === this.list().length) return false
    this.keep(left)
    return true
  }
}
