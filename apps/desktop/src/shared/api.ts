// The bridge between the renderer and the main process. The preload script
// exposes an object of this shape as `window.oyakata`.

export interface SpawnRequest {
  sessionId: string
  cwd: string
  /** Command to start inside the user's shell. Empty starts a plain shell. */
  command: string
  cols: number
  rows: number
}

export interface OyakataApi {
  platform: string
  loadState(): Promise<unknown>
  saveState(state: unknown): Promise<void>
  pickFolder(): Promise<string | null>
  spawn(req: SpawnRequest): Promise<{ ok: true } | { ok: false; error: string }>
  write(sessionId: string, data: string): void
  resize(sessionId: string, cols: number, rows: number): void
  kill(sessionId: string): void
  onData(listener: (sessionId: string, data: string) => void): () => void
  onExit(listener: (sessionId: string, exitCode: number) => void): () => void
}
