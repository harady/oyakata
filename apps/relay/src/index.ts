// The relay's entry on Cloudflare: the Worker and its Durable Object class (see relay.ts). How to set
// one up is in README.md; the names here must match the Durable Object binding there.

import { RELAY_PING, RELAY_PONG } from '../../../packages/core/src/relay.ts'
import { handleRelayRequest, RelayRoomCore, type RelayEnv, type RelayRuntime } from './relay.ts'

declare const WebSocketPair: { new (): { 0: CfWebSocket; 1: CfWebSocket } }
declare const WebSocketRequestResponsePair: new (request: string, response: string) => unknown

const runtime: RelayRuntime = {
  pair() {
    const pair = new WebSocketPair()
    return [pair[0], pair[1]]
  },
  upgrade: (client) => new Response(null, { status: 101, webSocket: client } as ResponseInit),
  autoResponse: () => new WebSocketRequestResponsePair(RELAY_PING, RELAY_PONG),
  now: () => Date.now(),
}

export default {
  fetch: (request: Request, env: RelayEnv) => handleRelayRequest(request, env, runtime),
}

/** One computer's Durable Object (the binding RELAY_ROOMS, class RelayRoom). */
export class RelayRoom {
  private readonly core: RelayRoomCore

  constructor(state: CfDurableObjectState) {
    this.core = new RelayRoomCore(state, runtime)
  }

  fetch(request: Request): Promise<Response> {
    return this.core.fetch(request)
  }

  webSocketMessage(ws: CfWebSocket, message: string | ArrayBuffer): void {
    this.core.webSocketMessage(ws, message)
  }

  webSocketClose(ws: CfWebSocket): void {
    this.core.webSocketClose(ws)
  }

  webSocketError(ws: CfWebSocket): void {
    this.core.webSocketError(ws)
  }

  alarm(): Promise<void> {
    return this.core.alarm()
  }
}
