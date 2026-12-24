// The phone's way to its computer through the relay (see packages/core/src/relay.ts): one WebSocket to
// the relay, a sealed channel with the computer inside it, and the page's requests to /api/… sent
// as frames on that channel. To the rest of the page it is `fetch`: each request gets a Response
// whose body is the computer's answer as it comes, so a stream (the events, a chat) reads the same
// as at home. When the connection drops, what was in flight fails, and the page's own retries open
// a new one.

import { parseRelayInvite, RELAY_CLOSE, relayPhoneHello, relayPhonePath, type RelayChannel, type RelayInvite, type RelayMessage } from '@oyakata/core'
import { loadItem, saveItem } from '../storage'
import { INVITE_KEY } from './phoneKeeps'

/** A computer to reach, and the pairing code its link came with. */
export interface RelayWay {
  invite: RelayInvite
  code?: string
}

function keptInvite(): RelayInvite | null {
  try {
    const kept = JSON.parse(loadItem(INVITE_KEY) ?? 'null') as RelayInvite | null
    // Only the relay that served this page: a kept one for another place is not used.
    return kept && kept.relay === location.origin ? kept : null
  } catch {
    return null
  }
}

/**
 * The computer to reach: the one in the page's address (from the QR code), or the one kept from
 * before. For a phone that is `paired`, the address of another computer does not take its place: it
 * is given back as `other`, to be asked about. The pairing code is given back once and not kept.
 */
export function relayInviteFromPage(paired: boolean): { way: RelayWay | null; other?: RelayWay } {
  const kept = keptInvite()
  const given = parseRelayInvite(location.href)
  if (!given) return { way: kept && { invite: kept } }
  // The key and the code out of the address, so they are not kept in the history or shared with it.
  history.replaceState(null, '', location.pathname)
  const { code, ...invite } = given
  const way = { invite, ...(code ? { code } : {}) }
  if (!paired || (kept?.pcId === invite.pcId && kept.key === invite.key)) return { way }
  // With no code there is nothing to pair with, so nothing to ask.
  return { way: kept && { invite: kept }, ...(code ? { other: way } : {}) }
}

/** Keeps the computer this phone was just paired with, for next time. */
export function keepRelay(invite: RelayInvite): void {
  saveItem(INVITE_KEY, JSON.stringify(invite))
}

/** Forgets the relay (the phone was removed on the computer). */
export function forgetRelay(): void {
  saveItem(INVITE_KEY, null)
}

interface Pending {
  start: (res: Response) => void
  fail: (error: Error) => void
  body: ReadableStreamDefaultController<Uint8Array> | null
  /** Stops listening for the request's abort, once it is over. */
  done: () => void
}

/** Waits this long for the relay and the computer to answer the hello. */
const MEET_MS = 10_000

/** Only the stage is shown. Never surface a socket URL, close reason or response body. */
export type LinkFailure = 'relay' | 'computer' | 'handshake' | 'app' | 'busy' | 'pairing'

export class RelayUnreached extends Error {
  readonly stage: LinkFailure

  constructor(stage: LinkFailure) {
    super(stage)
    this.stage = stage
  }
}

export class RelayLink {
  private readonly invite: RelayInvite
  private socket: WebSocket | null = null
  private channel: RelayChannel | null = null
  private connecting: Promise<void> | null = null
  /** Ends the connection being made, if one is. */
  private giveUp: (() => void) | null = null
  private nextId = 1
  private readonly pending = new Map<number, Pending>()

  constructor(invite: RelayInvite) {
    this.invite = invite
  }

  /** Opens the WebSocket and meets the computer, unless that is done or under way. */
  private connect(): Promise<void> {
    if (this.channel && this.socket?.readyState === WebSocket.OPEN) return Promise.resolve()
    this.connecting ??= this.meet().finally(() => (this.connecting = null))
    return this.connecting
  }

  private async meet(): Promise<void> {
    const hello = await relayPhoneHello(this.invite)
    let socket: WebSocket
    try {
      const url = new URL(relayPhonePath(this.invite.pcId), this.invite.relay)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      socket = new WebSocket(url)
    } catch {
      throw new RelayUnreached('relay')
    }
    let opened = false
    socket.binaryType = 'arraybuffer'
    this.socket = socket
    await new Promise<void>((resolve, reject) => {
      this.giveUp = () => {
        clearTimeout(timer)
        reject(new RelayUnreached(opened ? 'handshake' : 'relay'))
      }
      const timer = setTimeout(() => {
        reject(new RelayUnreached(opened ? 'handshake' : 'relay'))
        socket.close()
      }, MEET_MS)
      socket.onopen = () => {
        opened = true
        socket.send(hello.hello)
      }
      socket.onclose = (e) => {
        clearTimeout(timer)
        reject(new RelayUnreached(closeStage(e.code) ?? (opened ? 'handshake' : 'relay')))
      }
      socket.onmessage = async (e) => {
        clearTimeout(timer)
        socket.onmessage = null
        const channel = e.data instanceof ArrayBuffer ? await hello.finish(new Uint8Array(e.data)) : null
        if (!channel) {
          socket.close()
          return reject(new RelayUnreached('pairing'))
        }
        // Given up while the keys were made.
        if (this.socket !== socket) return
        this.giveUp = null
        this.channel = channel
        socket.onmessage = (m) => void this.receive(channel, m.data)
        socket.onclose = (event) => this.drop(socket, closeStage(event.code))
        resolve()
      }
    })
  }

  /** Bytes written to the connection and still to go out. */
  unsentBytes(): number {
    return this.socket?.bufferedAmount ?? 0
  }

  /** Lets go of a connection found gone (see linkWatch.ts), without waiting for its close; the next request opens a new one. */
  lose(): void {
    // One still being made too: begun while there was no network, it would be waited for to its end.
    this.giveUp?.()
    const socket = this.socket
    if (!socket) return
    this.drop(socket)
    socket.close()
  }

  /** The connection is gone: whatever was in flight on it fails. */
  private drop(socket: WebSocket, stage?: LinkFailure): void {
    if (this.socket !== socket) return
    this.socket = null
    this.channel = null
    const gone = stage ? new RelayUnreached(stage) : new Error('The connection to the computer was lost')
    for (const p of this.pending.values()) {
      p.done()
      p.fail(gone)
      try {
        p.body?.error(gone)
      } catch {
        // Already closed.
      }
    }
    this.pending.clear()
  }

  private async receive(channel: RelayChannel, data: unknown): Promise<void> {
    if (!(data instanceof ArrayBuffer)) return
    const message = await channel.openJson(new Uint8Array(data))
    if (!message) {
      // Not from the computer, or out of order: this connection can no longer be trusted.
      this.socket?.close()
      return
    }
    this.take(message)
  }

  private take(message: RelayMessage): void {
    const p = this.pending.get(message.id)
    if (!p) return
    if ('s' in message) {
      const body = new ReadableStream<Uint8Array>({
        start: (controller) => void (p.body = controller),
        cancel: () => void this.abort(message.id),
      })
      // A status with no body (such as 204) takes none.
      p.start(new Response([101, 204, 205, 304].includes(message.s) ? null : body, { status: message.s, headers: message.h ?? {} }))
    } else if ('b' in message && !('m' in message)) {
      p.body?.enqueue(new TextEncoder().encode(message.b))
    } else if ('end' in message) {
      this.pending.delete(message.id)
      p.done()
      try {
        p.body?.close()
      } catch {
        // Already closed.
      }
    }
  }

  private async send(message: RelayMessage): Promise<void> {
    const channel = this.channel
    const socket = this.socket
    if (!channel || !socket) throw new Error('Not connected')
    const frame = await channel.sealJson(message)
    socket.send(frame)
  }

  private async abort(id: number): Promise<void> {
    this.pending.get(id)?.done()
    this.pending.delete(id)
    await this.send({ id, abort: true }).catch(() => {})
  }

  /** As `fetch`, for the computer's /api/… paths, through the relay. */
  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    await this.connect()
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const id = this.nextId++
    const headers: Record<string, string> = {}
    new Headers(init.headers).forEach((value, name) => (headers[name] = value))
    const body = typeof init.body === 'string' ? init.body : undefined
    const signal = init.signal
    const onAbort = () => {
      const p = this.pending.get(id)
      // The answer already ended: nothing to stop.
      if (!p) return
      p.fail(new DOMException('Aborted', 'AbortError'))
      try {
        p.body?.error(new DOMException('Aborted', 'AbortError'))
      } catch {
        // Already closed.
      }
      void this.abort(id)
    }
    const done = () => signal?.removeEventListener('abort', onAbort)
    const answered = new Promise<Response>((start, fail) => this.pending.set(id, { start, fail, body: null, done }))
    signal?.addEventListener('abort', onAbort)
    await this.send({ id, m: init.method === 'POST' ? 'POST' : 'GET', p: path, h: headers, ...(body !== undefined ? { b: body } : {}) })
    return answered
  }
}

/** Older relays can close with no specific code. Only report what the connection established. */
function closeStage(code: number): LinkFailure | undefined {
  if (code === RELAY_CLOSE.noComputer) return 'computer'
  if (code === RELAY_CLOSE.tooMuch) return 'busy'
  if (code === RELAY_CLOSE.noHello) return 'handshake'
  return undefined
}
