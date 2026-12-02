type Visit = { workbenchId: string; sessionId: string }

const MAX_VISITS = 100

/** The conversations shown in one window, with a cursor for going back and forward. */
export class ConversationVisits {
  private entries: Visit[] = []
  private cursor = -1

  record(workbenchId: string, sessionId: string): void {
    const current = this.entries[this.cursor]
    if (current?.workbenchId === workbenchId && current.sessionId === sessionId) return
    this.entries = [...this.entries.slice(0, this.cursor + 1), { workbenchId, sessionId }].slice(-MAX_VISITS)
    this.cursor = this.entries.length - 1
  }

  snapshot(): { entries: readonly Visit[]; cursor: number } {
    return { entries: this.entries, cursor: this.cursor }
  }

  restore(value: unknown): void {
    if (!value || typeof value !== 'object') return
    const { entries, cursor } = value as { entries?: unknown; cursor?: unknown }
    if (!Array.isArray(entries) || entries.length > MAX_VISITS || typeof cursor !== 'number' ||
        !Number.isInteger(cursor) || cursor < 0 || cursor >= entries.length) return
    if (!entries.every((entry) => entry && typeof entry.workbenchId === 'string' && typeof entry.sessionId === 'string')) return
    this.entries = entries
    this.cursor = cursor
  }

  move(step: -1 | 1, isOpen: (visit: Visit) => boolean): Visit | undefined {
    for (let i = this.cursor + step; i >= 0 && i < this.entries.length; i += step) {
      const visit = this.entries[i]!
      if (!isOpen(visit)) continue
      this.cursor = i
      return visit
    }
    return undefined
  }
}
