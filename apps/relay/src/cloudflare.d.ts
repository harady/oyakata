// The few parts of the Cloudflare Workers runtime the relay uses, written out here so the relay is
// checked with the rest of the repository without a package of its own for them. The names and
// shapes are Cloudflare's (see its Durable Objects WebSocket Hibernation API).

interface CfWebSocket {
  readonly readyState: number
  send(message: string | ArrayBuffer | ArrayBufferView): void
  close(code?: number, reason?: string): void
  accept(): void
  serializeAttachment(value: unknown): void
  deserializeAttachment(): unknown
}

interface CfDurableObjectStorage {
  get<T = unknown>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<void>
  getAlarm(): Promise<number | null>
  setAlarm(at: number): Promise<void>
}

interface CfDurableObjectState {
  readonly storage: CfDurableObjectStorage
  acceptWebSocket(ws: CfWebSocket, tags?: string[]): void
  getWebSockets(tag?: string): CfWebSocket[]
  getTags(ws: CfWebSocket): string[]
  setWebSocketAutoResponse(pair: unknown): void
}

interface CfDurableObjectNamespace {
  idFromName(name: string): unknown
  get(id: unknown): { fetch(request: Request): Promise<Response> }
}
